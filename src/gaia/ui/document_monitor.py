# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""Document file monitor for automatic re-indexing.

Periodically checks indexed documents for file changes (modification time
and content hash) and triggers re-indexing when files are modified on disk.
"""

import asyncio
import logging
import os
import sqlite3
from contextlib import suppress
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, Iterable, Optional, Set

from gaia.llm.library_files import only_this_pc

from .database import ChatDatabase
from .library_reading import (
    CHANGED_UNREAD,
    ImagesWithheldError,
    LibraryRead,
    current_model,
    has_failed,
    may_read_held,
    read_again,
    read_by_gaia,
)
from .utils import EMBEDDER_MISSING_HINT
from .utils import compute_file_hash as _compute_file_hash

logger = logging.getLogger(__name__)

# Default polling interval in seconds
DEFAULT_INTERVAL = 30.0


def _get_file_info(filepath: str) -> Optional[tuple]:
    """Get file mtime and size, or None if missing/inaccessible.

    Returns:
        Tuple of (mtime_float, size_int) or None.
    """
    try:
        st = os.stat(filepath)
        return (st.st_mtime, st.st_size)
    except OSError:
        return None


class DocumentMonitor:
    """Periodically checks indexed documents for file changes and re-indexes.

    Uses a lightweight polling approach: checks file modification times
    every `interval` seconds. Only computes the full SHA-256 hash when
    the mtime has changed, minimizing disk I/O.

    Handles:
    - File modified on disk → re-index with new hash
    - File touched without content change → update stored mtime only
    - File deleted → log warning (does not remove from library)
    - Concurrent re-indexing → skips docs already being re-indexed
    """

    def __init__(
        self,
        db: ChatDatabase,
        index_fn: Callable[[Path], Awaitable[int]],
        interval: float = DEFAULT_INTERVAL,
        active_tasks: Optional[Dict[str, Any]] = None,
        startup_delay: float = 5.0,
    ):
        """Initialize the document monitor.

        Args:
            db: Database instance for reading/updating document records.
            index_fn: Async function that indexes a file and returns chunk count.
                      Signature: async def index_fn(filepath: Path) -> int
            interval: Polling interval in seconds (default: 30).
            active_tasks: Dict of currently active indexing tasks (doc_id → Task).
                          Used to avoid re-indexing docs that are being indexed
                          by user action.
            startup_delay: Seconds to wait before the first sweep, letting the
                          server finish starting. Lowered by tests.
        """
        self._db = db
        self._index_fn = index_fn
        self._interval = interval
        self._startup_delay = startup_delay
        self._active_tasks = active_tasks or {}
        self._task: Optional[asyncio.Task] = None
        self._reindexing: Set[str] = set()  # doc IDs currently being re-indexed
        #: The reader each held document was last read again for, so one that
        #: fails isn't tried every sweep.
        self._held_tried: Dict[str, str] = {}
        self._stop_event = asyncio.Event()
        self._check_count = 0
        self._reindex_count = 0

    async def start(self) -> None:
        """Start the monitor loop."""
        self._stop_event.clear()
        self._task = asyncio.create_task(self._run_loop())
        logger.info("Document monitor started (interval=%ds)", self._interval)

    async def stop(self) -> None:
        """Stop the monitor loop gracefully."""
        self._stop_event.set()
        if self._task:
            self._task.cancel()
            with suppress(asyncio.CancelledError):
                await self._task
            self._task = None
        logger.info(
            "Document monitor stopped (checked %d times, re-indexed %d docs)",
            self._check_count,
            self._reindex_count,
        )

    @property
    def is_running(self) -> bool:
        """True if the monitor loop is running."""
        return self._task is not None and not self._task.done()

    @property
    def reindexing_docs(self) -> Set[str]:
        """Set of document IDs currently being re-indexed."""
        return self._reindexing.copy()

    def reads_soon(self, docs: Iterable[Dict[str, Any]]) -> Set[str]:
        """The ids of *docs* whose held images the next sweep reads on this PC.

        None unless the model server's list says the model is on this PC; the
        sweep may read every file with such a model. Reads that list and looks
        at each file, so call it off the event loop.
        """
        from gaia import harness_modes

        held = [doc for doc in docs if doc.get("images_held")]
        if (
            not held
            or not self.is_running
            or not harness_modes.current().on("document_search")
        ):
            return set()
        model = current_model()
        if model is None or only_this_pc().withheld_from(model) is not None:
            return set()
        return {
            doc["id"]
            for doc in held
            if doc.get("indexing_status") in ("complete", "failed")
            and doc.get("filepath")
            and self._held_tried.get(doc["id"]) != model
            and not has_failed(doc, model)
            and _get_file_info(doc["filepath"]) is not None
        }

    async def _run_loop(self) -> None:
        """Main polling loop: sleep, check documents, repeat."""
        # Initial delay to let the server finish starting up
        await asyncio.sleep(self._startup_delay)

        while not self._stop_event.is_set():
            try:
                await self._check_documents()
                self._check_count += 1
            except asyncio.CancelledError:
                break
            except Exception:
                logger.exception("Document monitor error during check")

            # Wait for interval or until stopped
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=self._interval)
                break  # stop_event was set
            except asyncio.TimeoutError:
                pass  # Normal timeout, continue loop

    async def _check_documents(self) -> None:
        """Check all indexed documents for file changes."""
        from gaia import harness_modes

        # Re-indexing loads the search model; the library is off, so it waits.
        if not harness_modes.current().on("document_search"):
            return
        docs = self._db.list_documents()
        loop = asyncio.get_running_loop()

        for doc in docs:
            doc_id = doc["id"]
            filepath = doc.get("filepath")
            status = doc.get("indexing_status", "complete")

            if await self._read_held(doc):
                continue

            # Skip docs that are not in a stable state
            if status not in ("complete", "missing"):
                continue

            if not filepath or doc_id in self._reindexing:
                continue

            # Skip docs currently being indexed by user action
            if doc_id in self._active_tasks:
                continue

            stored_mtime = doc.get("file_mtime")
            stored_hash = doc.get("file_hash")

            # Check file existence and mtime (non-blocking via executor)
            file_info = await loop.run_in_executor(None, _get_file_info, filepath)

            if file_info is None:
                # File deleted or inaccessible
                if status != "missing":
                    logger.warning(
                        "Indexed file no longer accessible: %s (doc_id=%s)",
                        filepath,
                        doc_id,
                    )
                    self._db.update_document_status(doc_id, "missing")
                continue

            current_mtime, current_size = file_info

            # Repair before the fast path — a reconnected drive keeps its mtime.
            if status == "missing":
                logger.info(
                    "Indexed file is reachable again: %s (doc_id=%s)",
                    filepath,
                    doc_id,
                )
                self._db.update_document_status(doc_id, "complete")
                status = "complete"
                # Size too: mtime alone is trustworthy only while the monitor
                # has been watching, and it was not.
                if current_size != doc.get("file_size"):
                    stored_mtime = None

            # Fast path: mtime unchanged → skip hash computation
            if stored_mtime is not None and current_mtime == stored_mtime:
                continue

            # Mtime changed: compute hash to confirm actual content change
            try:
                new_hash = await loop.run_in_executor(
                    None, _compute_file_hash, Path(filepath)
                )
            except Exception as e:
                logger.warning("Failed to hash file %s: %s", filepath, e)
                continue

            if new_hash == stored_hash:
                # Mtime changed but content identical (e.g., file was touched)
                # Update stored mtime to avoid re-checking next cycle
                logger.debug("File touched (mtime changed, hash same): %s", filepath)
                self._db.update_document_mtime(doc_id, current_mtime)
                if doc.get("images_held") == CHANGED_UNREAD:
                    # Put back: it is the version the library read.
                    reading = await loop.run_in_executor(
                        None, read_again, doc, None, False
                    )
                    await self._reindex_document(
                        doc, new_hash, current_mtime, current_size, reading=reading
                    )
                continue

            # Content actually changed → re-index
            logger.info(
                "File content changed, re-indexing: %s (doc_id=%s)",
                filepath,
                doc_id,
            )
            await self._reindex_document(doc, new_hash, current_mtime, current_size)

    async def _read_held(self, doc: Dict[str, Any]) -> bool:
        """Read *doc* again if its held images may go to the reader set now."""
        doc_id, filepath = doc["id"], doc.get("filepath")
        if (
            not doc.get("images_held")
            or doc.get("indexing_status") not in ("complete", "failed")
            or not filepath
            or doc_id in self._reindexing
            or doc_id in self._active_tasks
        ):
            return False
        loop = asyncio.get_running_loop()
        model = await loop.run_in_executor(None, current_model)
        if (
            model is None
            or self._held_tried.get(doc_id) == model
            or has_failed(doc, model)
        ):
            return False
        self._held_tried.pop(doc_id, None)
        if not await loop.run_in_executor(None, may_read_held, doc, model):
            return False
        info = await loop.run_in_executor(None, _get_file_info, filepath)
        if info is None:
            return False
        try:
            new_hash = await loop.run_in_executor(
                None, _compute_file_hash, Path(filepath)
            )
        except OSError as e:
            logger.warning("Failed to hash file %s: %s", filepath, e)
            return False
        self._held_tried[doc_id] = model
        logger.info("Reading the images of %s, unread until now", filepath)
        changed = new_hash != doc.get("file_hash")
        reading = await loop.run_in_executor(None, read_again, doc, None, changed)
        reading.asked = model
        await self._reindex_document(doc, new_hash, *info, reading=reading)
        return True

    async def _reindex_document(
        self,
        doc: Dict[str, Any],
        new_hash: str,
        mtime: float,
        size: int,
        reading: Optional[LibraryRead] = None,
    ) -> None:
        """Re-index a single document whose file content has changed.

        Its text is read; images go only where *reading* allows, by default a
        reader on this PC or the one picked in Settings. The rest is held back
        and shown on the document.
        """
        reading = reading or read_by_gaia(doc, changed=True)
        doc_id = doc["id"]
        filepath = doc["filepath"]
        self._reindexing.add(doc_id)
        self._db.update_document_status(doc_id, "indexing")

        try:
            with reading.open():
                chunk_count = await self._index_fn(Path(filepath))
            if chunk_count == 0:
                self._db.update_document_status(
                    doc_id,
                    "failed",
                    last_error="Re-indexing the edited file produced no text.",
                )
                logger.warning(
                    "Re-indexing returned 0 chunks for %s (doc_id=%s)",
                    filepath,
                    doc_id,
                )
            else:
                self._save_reindex(doc, new_hash, mtime, chunk_count, size)
                self._db.set_document_images(doc_id, image_reader=reading.reader)
                if reading.held_back or not reading.images_unread:
                    self._db.set_document_images(doc_id, **reading.outcome(read=True))
        except ImagesWithheldError as e:
            # Nothing to index without its images: keep what the library had.
            self._db.set_document_images(doc_id, **reading.outcome(read=False))
            if doc.get("chunk_count"):
                self._db.update_document_status(doc_id, "complete")
            else:
                self._db.update_document_status(
                    doc_id, "failed", last_error=str(e), error_kind=e.kind
                )
            self._db.update_document_mtime(doc_id, mtime)
            logger.info("Changed file %s waits: %s", filepath, e)
        except Exception as e:
            missing = getattr(e, "kind", None) == "embedder_missing"
            self._db.update_document_status(
                doc_id,
                "failed",
                error_kind="embedder_missing" if missing else None,
                last_error=(
                    EMBEDDER_MISSING_HINT
                    if missing
                    else f"Re-indexing the edited file failed: {e}"
                ),
            )
            logger.exception("Re-indexing failed for %s", filepath)
        finally:
            self._reindexing.discard(doc_id)

    def _save_reindex(
        self, doc: Dict[str, Any], new_hash: str, mtime: float, chunks: int, size: int
    ) -> None:
        doc_id, filepath = doc["id"], doc["filepath"]
        try:
            self._db.reindex_document(doc_id, new_hash, mtime, chunks, size)
        except sqlite3.IntegrityError:
            other = self._db.get_document_by_hash(new_hash)
            if other is None:
                raise
            # Same content as another library document; the hash is unique.
            reason = (
                f"{doc['filename']} now has the same content as "
                f"{other['filename']} ({other['filepath']}), which is already "
                "in the library. Remove one of them."
            )
            self._db.update_document_status(doc_id, "failed", last_error=reason)
            logger.warning("Re-indexing %s not saved: %s", filepath, reason)
            return
        self._reindex_count += 1
        logger.info("Re-indexed %s: %d chunks (doc_id=%s)", filepath, chunks, doc_id)
