# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Who may read the images and scanned pages of a library file.

A person's add from a phone names the reader they agreed to, and the file's
images go to that reader or nowhere. When GAIA reads a file again by itself,
images go only to a reader on this PC or the image model picked in Settings.
What was held back is recorded on the document, so the apps can show it.
"""

from __future__ import annotations

import logging
import os
from contextlib import contextmanager
from typing import Any, Dict, Iterator, Optional

from gaia.llm.image_gate import ImageGate, image_gate, own_reading_gate

from .image_consent import consent_key, provider_name

logger = logging.getLogger(__name__)

#: The reader of an add nobody had to be asked about: images stay on this PC.
THIS_PC = "this_pc"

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


def reader_name(model: str) -> str:
    """What a yes to *model* is kept under: its provider, else the model itself."""
    return consent_key(_place_of(model)) or f"model:{model}"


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


def current_reader() -> str:
    """The name of whoever reads library images now, as an add records it."""
    place = _current_place()
    if place is not None and not place.remote:
        return THIS_PC
    model = current_model()
    return consent_key(place) or f"model:{model or 'unknown'}"


class LibraryRead:
    """One reading of a library file: who may get its images, and what was held."""

    def __init__(
        self, gate: Optional[ImageGate], reader: Optional[str], changed: bool = False
    ):
        self.gate = gate
        #: Kept on the document, so a retry after an outage holds to it.
        self.reader = reader
        self.changed = changed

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
        if not self.held_back:
            return {"images_held": None, "images_held_model": None}
        if self.changed:
            state = CHANGED if read else CHANGED_UNREAD
        else:
            state = ADDED if read else ADDED_UNREAD
        return {"images_held": state, "images_held_model": self.gate.refused}


def _only(reader: str) -> ImageGate:
    return ImageGate(standing=lambda model: reader_name(model) == reader)


def add_by_person(reader: Optional[str]) -> LibraryRead:
    """An add. *reader* is who the person agreed to; None is a caller that doesn't say.

    Without it the current reader gets the images, and is the one a retry holds to.
    """
    if reader is None:
        return LibraryRead(None, current_reader())
    return LibraryRead(_only(reader), reader)


def read_again(
    doc: Dict[str, Any], reader: Optional[str], changed: bool
) -> LibraryRead:
    """A Retry or Read again of *doc*, whose bytes may have *changed* since.

    *reader* is the one named to the person who asked. Without it a file that
    never got in keeps its add's reader, and a changed one gets GAIA's own rule.
    """
    changed = changed or doc.get("images_held") in (CHANGED, CHANGED_UNREAD)
    if reader is not None:
        return LibraryRead(_only(reader), reader, changed)
    kept = doc.get("image_reader")
    if kept is None or changed:
        return LibraryRead(own_reading_gate(), kept, changed)
    return LibraryRead(_only(kept), kept)


def read_by_gaia(doc: Dict[str, Any], changed: bool) -> LibraryRead:
    """A reading nobody asked for: the library's own watch over its files."""
    return LibraryRead(own_reading_gate(), doc.get("image_reader"), changed)


def may_read_held(doc: Dict[str, Any], model: str) -> bool:
    """Whether *doc*'s held images may go to *model* now, with nobody asked again."""
    return read_again(doc, None, False).gate.withheld_from(model) is None


def held_for_response(doc: Dict[str, Any]) -> Optional[Dict[str, Optional[str]]]:
    """The held images of *doc*, naming who would get them if it were read now."""
    state = doc.get("images_held")
    if not state:
        return None
    place = _current_place()
    if place is not None and place.remote:
        return {
            "state": state,
            "reader": current_reader(),
            "provider": provider_name(place),
        }
    model = doc.get("images_held_model") or "unknown"
    return {
        "state": state,
        "reader": reader_name(model),
        "provider": provider_name(_place_of(model)),
    }


def read_before(docs: Any) -> list:
    """Paths of *docs* GAIA read before a chat did: reading one again is GAIA's own.

    A file just dropped into a chat has a row no index has filled yet; the chat
    is the first to read it.
    """
    return [
        doc["filepath"]
        for doc in docs
        if doc.get("filepath")
        and (
            doc.get("chunk_count")
            or doc.get("images_held")
            or doc.get("image_reader")
            or _edited(doc)
        )
    ]


def _edited(doc: Dict[str, Any]) -> bool:
    try:
        return doc.get("file_mtime") not in (None, os.stat(doc["filepath"]).st_mtime)
    except OSError:
        return False
