# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Who may read the images and scanned pages of a library file.

A person's add from a phone names the reader they agreed to, and the file's
images go to that reader or nowhere. When GAIA reads a file again by itself,
images go only to a reader on this PC or the image model picked in Settings.
What was held back, or could not be read, is recorded on the document, so the
apps can show it.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import time
from contextlib import closing, contextmanager
from typing import Any, Dict, Iterator, List, NamedTuple, Optional, Tuple

from gaia.llm.image_gate import ImageGate, image_gate, own_reading_gate
from gaia.llm.library_files import THIS_PC, library_gate, only_reader

from .image_consent import consent_key, provider_name

logger = logging.getLogger(__name__)

#: What a document says about images that were held back.
ADDED = "added"
ADDED_UNREAD = "added_unread"
CHANGED = "changed"
CHANGED_UNREAD = "changed_unread"

#: ``error_kind`` of a new file with nothing but images that were held back.
WITHHELD_KIND = "images_withheld"


class ImagesWithheldError(RuntimeError):
    """A file holds only images, and they may not go to the current reader."""

    kind = WITHHELD_KIND


def _place_of(model: str) -> Any:
    from gaia.llm.hybrid import HybridConfigError

    from ._chat_helpers import model_place

    try:
        return model_place(model)
    except HybridConfigError as exc:
        logger.warning("Can't tell where %s runs: %s", model, exc)
        return None


def _current_place() -> Any:
    from gaia.llm.hybrid import HybridConfigError

    from ._chat_helpers import _image_place

    try:
        return _image_place(None)
    except HybridConfigError as exc:
        logger.warning("Can't tell where images are read: %s", exc)
        return None


def current_model() -> Optional[str]:
    """The model that would read a library file's images now, if GAIA can tell."""
    from gaia.config import GaiaConfigError
    from gaia.llm.lemonade_client import (
        LemonadeClientError,
        resolve_default_vision_model,
    )

    place = _current_place()
    if place is not None:
        return place.model or None
    try:
        return resolve_default_vision_model()
    except (GaiaConfigError, LemonadeClientError) as exc:
        logger.warning("Can't tell which model reads images: %s", exc)
        return None


#: How long :func:`proven_here` keeps an answer; the apps ask every few seconds.
_PROVEN_FOR_S = 10.0
_proven: Dict[str, Tuple[float, bool]] = {}


def proven_here(model: str) -> bool:
    """Whether nothing speaks against *model* running on this PC.

    GAIA takes a model it declares for a local one; the model server's own list
    decides when it can be read. Only for naming the reader: before an image is
    sent, the gate reads the list itself.
    """
    now = time.monotonic()
    known = _proven.get(model)
    if known is None or now - known[0] > _PROVEN_FOR_S:
        known = _proven[model] = (now, _listed_here(model))
    return known[1]


def _listed_here(model: str) -> bool:
    from gaia.llm.hybrid import HybridConfigError
    from gaia.llm.inference_location import check_listed_as_local
    from gaia.llm.lemonade_client import LemonadeClientError

    if not model:
        return True  # images are not read at all
    try:
        return check_listed_as_local(model)
    except LemonadeClientError as exc:
        logger.warning("Can't check that %s runs on this PC: %s", model, exc)
        return True
    except HybridConfigError as exc:
        logger.warning("Can't tell where %s runs: %s", model, exc)
        return False


class ReaderNow(NamedTuple):
    """Who reads library images now."""

    #: As ``image_reader`` takes it: a provider's key, ``this_pc`` or ``model:<id>``.
    name: str
    #: For display; None for this PC and for a reader GAIA can't name.
    provider: Optional[str]
    #: The model itself; None when GAIA can't tell.
    model: Optional[str] = None


def reader_now() -> ReaderNow:
    """May read the model server's list, so never call it on the event loop."""
    place = _current_place()
    if place is not None and not place.remote and proven_here(place.model):
        return ReaderNow(THIS_PC, None, place.model)
    key = consent_key(place)
    if key is not None:
        return ReaderNow(key, provider_name(place), place.model)
    model = current_model()
    return ReaderNow(f"model:{model or 'unknown'}", None, model)


def current_reader() -> str:
    """The name of whoever reads library images now, as an add records it."""
    return reader_now().name


class LibraryRead:
    """One reading of a library file: who may get its images, and what was held."""

    def __init__(
        self, gate: Optional[ImageGate], reader: Optional[str], changed: bool = False
    ):
        self.gate = gate
        #: Kept on the document, so a retry after an outage holds to it.
        self.reader = reader
        self.changed = changed
        #: The model this reading was meant for, when the library's watch started it.
        self.asked: Optional[str] = None

    @contextmanager
    def open(self) -> Iterator[None]:
        with image_gate(self.gate):
            yield

    @property
    def held_back(self) -> bool:
        return self.gate is not None and self.gate.left_unread

    @property
    def images_unread(self) -> bool:
        """Images went unread for any reason, such as a reader that didn't answer."""
        return self.gate is not None and self.gate.images_unread

    def outcome(self, *, read: bool) -> Dict[str, Optional[str]]:
        """What the document's row says about its images now."""
        row = dict.fromkeys(
            ("images_held", "images_held_model", "image_readers_failed")
        )
        if self.held_back:
            if self.changed:
                state = CHANGED if read else CHANGED_UNREAD
            else:
                state = ADDED if read else ADDED_UNREAD
            row.update(images_held=state, images_held_model=self.gate.refused)
        elif read and self.gate is not None and self.gate.readers_failed:
            # The library has this version, so who may read it is on record.
            failed = dict.fromkeys(
                filter(None, [*self.gate.readers_failed, self.asked])
            )
            row.update(images_held=ADDED, image_readers_failed=json.dumps([*failed]))
        return row


def _asked_for(gate: ImageGate) -> ImageGate:
    """*gate* for a reading that also sends the pages a reader failed on before."""
    gate.retry_failed = True
    return gate


def readers_failed(doc: Dict[str, Any]) -> List[str]:
    """The models that failed on some of *doc*'s images."""
    return json.loads(doc.get("image_readers_failed") or "[]")


def has_failed(doc: Dict[str, Any], model: str) -> bool:
    """Whether *model* already failed on some of *doc*'s images."""
    from gaia.llm.lemonade_client import _model_ids_match

    return any(_model_ids_match(failed, model) for failed in readers_failed(doc))


def add_by_person(reader: Optional[str]) -> LibraryRead:
    """An add. *reader* is who the person agreed to; None is a caller that doesn't say.

    Without it the current reader gets the images, and is the one a retry holds to.
    """
    if reader is None:
        anyone = ImageGate(standing=lambda _model: True)
        return LibraryRead(_asked_for(anyone), current_reader())
    return LibraryRead(_asked_for(only_reader(reader)), reader)


def read_again(
    doc: Dict[str, Any], reader: Optional[str], changed: bool
) -> LibraryRead:
    """A Retry or Read again of *doc*, whose bytes may have *changed* since.

    *reader* is the one named to the person who asked. Without it a file that
    never got in keeps its add's reader, and a changed one gets GAIA's own rule.
    """
    # Its new content is the library's already. With CHANGED_UNREAD it isn't, so
    # the caller's comparison tells, also when the file was put back.
    changed = changed or doc.get("images_held") == CHANGED
    if reader is not None:
        return LibraryRead(_asked_for(only_reader(reader)), reader, changed)
    # A yes was for the bytes it was given for, so it isn't kept with new ones.
    kept = None if changed else doc.get("image_reader")
    return LibraryRead(_asked_for(library_gate(kept, changed)), kept, changed)


def read_by_gaia(doc: Dict[str, Any], changed: bool) -> LibraryRead:
    """A reading nobody asked for: the library's own watch over its files."""
    return LibraryRead(
        own_reading_gate(), None if changed else doc.get("image_reader"), changed
    )


def may_read_held(doc: Dict[str, Any], model: str) -> bool:
    """Whether *doc*'s held images may go to *model* now, with nobody asked again."""
    changed = doc.get("images_held") == CHANGED_UNREAD
    return read_again(doc, None, changed).gate.withheld_from(model) is None


def held_for_response(
    doc: Dict[str, Any], now: Optional[ReaderNow] = None, *, soon: bool = False
) -> Optional[Dict[str, Any]]:
    """The held images of *doc*, naming who would get them if it were read now.

    *now* saves asking again for each row of a list. *soon* is whether the
    library watch reads *doc* next, which only counts for a reader on this PC.
    """
    state = doc.get("images_held")
    if not state:
        return None
    now = now or reader_now()
    return {
        "state": state,
        "reader": now.name,
        "provider": now.provider,
        "reads_soon": soon and now.name == THIS_PC,
        "failed": bool(readers_failed(doc)),
        "agreed": _agreed(doc, now),
    }


def _agreed(doc: Dict[str, Any], now: ReaderNow) -> bool:
    """Whether the person's yes for this version of *doc* covers who reads now."""
    changed = doc.get("images_held") == CHANGED_UNREAD or _edited(doc)
    again = read_again(doc, None, changed)
    # With no yes on record the gate has only GAIA's own rule, which is no yes.
    if now.name == THIS_PC or not now.model or again.changed or not again.reader:
        return False
    return again.gate.withheld_from(now.model) is None


def record_held(db: Any, path: str, *, text_read: bool) -> None:
    """Show on *path*'s row that a chat could not have its images.

    Only where the library itself would hold them back too: a phone's turn may
    refuse a reader the row's own add agreed to.
    """
    names = {path, os.path.realpath(path)}
    found = next((d for d in db.list_library_files() if d["filepath"] in names), None)
    doc = db.get_document(found["id"]) if found else None
    if (
        doc is None
        or doc.get("images_held")
        or doc.get("indexing_status") != "complete"
        or _edited(doc)
    ):
        return
    model = current_model()
    if model is None or may_read_held(doc, model):
        return
    db.set_document_images(
        doc["id"],
        images_held=ADDED if text_read else ADDED_UNREAD,
        images_held_model=model,
    )


#: How many library files a chat is told about one by one.
LIBRARY_FILES_LIMIT = 5000


def library_files(db: Any, attached_ids: Any = ()) -> Dict[str, Any]:
    """What a chat's agent may do with the images of each library file.

    The chat's own documents come first and are never cut. Past
    ``LIBRARY_FILES_LIMIT`` the list says it isn't complete, and the agent keeps
    the images of any file it doesn't find there on this PC. See
    :class:`gaia.llm.library_files.LibraryFiles`.
    """
    attached = set(attached_ids or ())
    files, rest = [], []
    for doc in db.list_library_files():
        if doc["id"] not in attached:
            rest.append(_library_file(doc))
        elif _read_before(doc):
            files.append(_library_file(doc))
    room = max(0, LIBRARY_FILES_LIMIT - len(files))
    return {"complete": len(rest) <= room, "files": files + rest[:room]}


class _SavedLibrary:
    """The library as saved, for a process that doesn't own the app's database."""

    def list_library_files(self) -> List[Dict[str, Any]]:
        from .database import LIBRARY_FILES_SQL, default_db_path

        path = default_db_path()
        if not path.exists():
            return []
        with closing(
            sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
        ) as conn:
            conn.row_factory = sqlite3.Row
            return [dict(row) for row in conn.execute(LIBRARY_FILES_SQL)]


def saved_library_files() -> Dict[str, Any]:
    """:func:`library_files` read from disk, for a turn run outside the app.

    A library that can't be read isn't complete, so the images of any file stay
    on this PC.
    """
    try:
        return library_files(_SavedLibrary())
    except (OSError, sqlite3.Error) as exc:
        logger.error("Can't read who may read the library's images: %s", exc)
        return {"complete": False, "files": []}


def _library_file(doc: Dict[str, Any]) -> Dict[str, Any]:
    from .database import is_waiting_hash

    # Its hash is the new content's; with CHANGED_UNREAD it is still the old one's.
    changed = doc.get("images_held") == CHANGED
    entry = {
        "path": doc["filepath"],
        "image_reader": None if changed else doc.get("image_reader"),
    }
    sha256 = doc.get("file_hash")
    if sha256 and not is_waiting_hash(sha256):
        entry["sha256"] = sha256
    return entry


def _read_before(doc: Dict[str, Any]) -> bool:
    """Whether GAIA read *doc* before a chat did.

    A file just dropped into a chat has a row no index has filled yet; the chat
    is the first to read it.
    """
    return bool(
        doc.get("chunk_count")
        or doc.get("images_held")
        or doc.get("image_reader")
        or _edited(doc)
    )


def _edited(doc: Dict[str, Any]) -> bool:
    try:
        return doc.get("file_mtime") not in (None, os.stat(doc["filepath"]).st_mtime)
    except OSError:
        return False
