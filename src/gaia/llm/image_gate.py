# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Whether an image may go to a model outside this PC.

A gate is held over a turn started on a phone or joined from one, over a run nobody is asked about,
over a library file being indexed, and over a file GAIA reads again by itself.
With none open, nothing here refuses or asks. The check sits in ``VLMClient``, where an image is about to be sent, so
every reader passes it; only the image tools ask, through :meth:`ImageGate.ask`.
"""

from __future__ import annotations

import contextvars
import threading
from collections.abc import Hashable
from contextlib import contextmanager
from typing import Callable, Dict, Iterator, List, Optional, Set, Tuple

from gaia.logger import get_logger

log = get_logger(__name__)

#: What a reader GAIA can't place is called mid-sentence.
UNPLACED_READER = "a model GAIA can't place"


def _provider_of(model: str) -> Optional[str]:
    """Who runs *model*, as it reads mid-sentence; None when GAIA can't tell."""
    from gaia.llm.hybrid import HybridConfigError
    from gaia.llm.inference_location import known_cloud_provider, provider_phrase

    try:
        provider = known_cloud_provider(model)
    except HybridConfigError as exc:
        log.warning("Can't tell who runs %s: %s", model, exc)
        return None
    return provider_phrase(provider) if provider else None


def _runs_here(model: str, base_url: Optional[str]) -> bool:
    from gaia.llm.inference_location import listed_as_local

    return listed_as_local(model, base_url)


def reader_choice(chat_model: Optional[str] = None) -> Hashable:
    """The settings that pick who reads images; a yes ends when they change."""
    from gaia.config import GaiaConfig, GaiaConfigError

    try:
        config = GaiaConfig.load()
    except GaiaConfigError as exc:
        log.warning("Can't tell which model reads images now: %s", exc)
        return object()  # equal to nothing, so no yes outlives it
    return (chat_model, config.last_model, config.default_model, config.vision_model)


def picked_in_settings(model: str) -> bool:
    """Whether the user chose *model* as the image model (``vision_model``)."""
    from gaia.config import GaiaConfig, GaiaConfigError
    from gaia.llm.lemonade_client import _model_ids_match

    try:
        picked = GaiaConfig.load().vision_model
    except GaiaConfigError as exc:
        log.warning("Can't tell which image model is chosen: %s", exc)
        return False
    return bool(picked) and _model_ids_match(picked, model)


class ImageGate:
    """The user's say over images for one turn, or for one library file.

    Work that outlives the turn, such as indexing a long document, keeps the
    gate and passes it before each image. So a yes stops counting once the
    choice of reader changes, covers one document at most after
    :meth:`reply_over`, and nothing after :meth:`end`.
    """

    def __init__(
        self,
        allowed_model: Optional[str] = None,
        agreed: Optional[Callable[[str], bool]] = None,
        *,
        choice: Callable[[], Hashable] = reader_choice,
        ended: Callable[[], bool] = lambda: False,
        standing: Callable[[str], bool] = lambda _model: False,
        text_stays: bool = False,
        asks: bool = True,
    ):
        """*allowed_model*, and any model *agreed* says yes to, are not asked about.

        *choice* identifies who reads images now; *ended* turns true when no
        more images may leave this PC. *standing* is a rule that holds without a
        question; it is asked before every image, so its answer is never kept.
        *text_stays* keeps the document's text on this PC too. *asks* is False
        where nobody is there to answer, whatever the console says.
        """
        self._asks = asks
        self._standing = standing
        self._text_stays = text_stays
        #: The model that last asked for an image and didn't get it.
        self.refused: Optional[str] = None
        #: A document was indexed, or failed, with images this gate held back.
        self.left_unread = False
        #: A document was indexed with images unread, for whatever reason.
        self.images_unread = False
        #: Every model that failed on images of the document indexed last, which
        #: has its text without them; empty when none did.
        self.readers_failed: List[str] = []
        #: Send the pages a model failed on before once more: a person asked.
        self.retry_failed = False
        self._agreed = agreed or (lambda _model: False)
        self._choice = choice
        self._ended = ended
        self._over = threading.Event()
        #: The documents being indexed, in the order they started.
        self._reading: List[object] = []
        self._replied = False
        #: The one document that may finish once the reply is over.
        self._may_finish: Optional[object] = None
        #: Each model the user said yes to, and the choice in force then.
        self._allowed: Dict[str, Hashable] = {}
        #: Models whose yes ended with a changed choice: only a new answer counts.
        self._lapsed: Set[str] = set()
        #: Those of ``_allowed`` nobody was asked about here: the yes came with a message.
        self._sent: Set[str] = set()
        self._yes_lock = threading.Lock()
        if allowed_model:
            self._allowed[allowed_model] = choice()
            self._sent.add(allowed_model)
        self._refusal: Optional[str] = None
        # Proven once per turn, so a document's pages don't each read the model list.
        self._here: Set[Tuple[str, Optional[str]]] = set()
        # Held while asking, so two images at once are one question.
        self._lock = threading.RLock()

    @property
    def in_force(self) -> bool:
        """Whether this gate decides about images now."""
        return True

    def follow(self, choice: Callable[[], Hashable], ended: Callable[[], bool]) -> None:
        """Take *choice* and *ended* from the agent, once the turn has set it up."""
        with self._yes_lock:
            self._choice = choice
            self._ended = ended
            now = choice()
            self._allowed = {model: now for model in self._allowed}

    def end(self) -> None:
        """No more images leave this PC, whatever was allowed."""
        self._over.set()

    def reply_over(self) -> None:
        """The turn's run ended: a yes now covers only the document that started
        first of those being indexed, until it is done."""
        with self._yes_lock:
            if not self._replied:
                self._replied = True
                self._may_finish = self._reading[0] if self._reading else None

    @contextmanager
    def reading_document(self) -> Iterator[None]:
        """Mark what this context sends as pages of one document."""
        document = object()
        with self._yes_lock:
            self._reading.append(document)
        token = _DOCUMENT.set(document)
        try:
            yield
        finally:
            _DOCUMENT.reset(token)
            with self._yes_lock:
                self._reading.remove(document)

    def _has_ended(self) -> bool:
        if self._over.is_set() or self._ended():
            return True
        with self._yes_lock:
            return self._replied and (
                self._may_finish is None or _DOCUMENT.get() is not self._may_finish
            )

    def _said_yes(self, model: str) -> bool:
        with self._yes_lock:
            if model not in self._allowed:
                if model in self._lapsed or not self._agreed(model):
                    return False
                self._allowed[model] = self._choice()
                self._sent.add(model)
            if self._allowed[model] == self._choice():
                return True
            del self._allowed[model]
            self._sent.discard(model)
            self._lapsed.add(model)
            return False

    def _is_here(self, model: str, base_url: Optional[str]) -> bool:
        if (model, base_url) not in self._here:
            if not _runs_here(model, base_url):
                return False
            self._here.add((model, base_url))
        return True

    def withheld_from(
        self, model: Optional[str], base_url: Optional[str] = None
    ) -> Optional[str]:
        """Who would get an image sent to *model* without a yes, or None if it may go.

        Never asks. *base_url* is the server it is sent through; None is the
        configured one.
        """
        if model and (
            (not self._has_ended() and (self._standing(model) or self._said_yes(model)))
            or self._is_here(model, base_url)
        ):
            return None
        self.refused = model
        return (_provider_of(model) if model else None) or UNPLACED_READER

    def text_withheld_from(
        self, model: Optional[str], base_url: Optional[str] = None
    ) -> Optional[str]:
        """Who would get text sent to *model* that has to stay here, or None."""
        if not self._text_stays or (model and self._is_here(model, base_url)):
            return None
        self.refused = model
        return (_provider_of(model) if model else None) or UNPLACED_READER

    def ask(
        self,
        model: Optional[str],
        question: Callable[[Optional[str]], Optional[bool]],
        base_url: Optional[str] = None,
    ) -> Optional[str]:
        """Why an image may not go to *model*, or None when it may; asks if needed.

        *question* gets the provider's name (None when unknown) and returns the
        user's answer, or None when nobody gave one. A yes covers *model* for
        the rest of the turn, a no every later image in it.
        """
        with self._lock:
            who = self.withheld_from(model, base_url)
            if who is None:
                return None
            if self._has_ended():
                return "This reply is over or was stopped, so this image was not read."
            if self._refusal is None:
                asked_under = self._choice()
                named = None if who == UNPLACED_READER else who
                answer = question(named) if self._asks else None
                if answer is True and model:
                    with self._yes_lock:
                        self._allowed[model] = asked_under
                        self._sent.discard(model)
                        self._lapsed.discard(model)
                    return None
                said = "The user said no to" if answer is False else "Nobody allowed"
                self._refusal = (
                    f"{said} sending images to {who}, so this image was not read. "
                    "That holds for every image in this reply: don't call an image "
                    "tool again. Tell the user what you could not see. Don't try to "
                    "read the image another way: no shell commands, OCR tools or "
                    "guesses."
                )
            return self._refusal


class JoinableGate(ImageGate):
    """The gate over a turn that messages from phones can join.

    It holds nothing back until the first one, which may be the message that
    started the turn. Each narrows it: a yes that came with a message counts
    only while every phone in the turn sent it. A yes given to a question asked
    in the turn covers everyone in it.
    """

    def __init__(self, ended: Callable[[], bool]):
        super().__init__(ended=ended)
        self._joined = threading.Event()

    @property
    def in_force(self) -> bool:
        return self._joined.is_set()

    def join(self, agreed: Callable[[str], bool]) -> None:
        """A phone's message joins the turn; *agreed* is what that phone said yes to."""
        with self._yes_lock:
            if self._joined.is_set():
                before = self._agreed
                self._agreed = lambda model: before(model) and agreed(model)
                for model in [m for m in self._sent if not agreed(m)]:
                    del self._allowed[model]
                    self._sent.discard(model)
            else:
                self._agreed = agreed
            self._joined.set()


#: The document whose pages this context is reading, if any.
_DOCUMENT: contextvars.ContextVar[Optional[object]] = contextvars.ContextVar(
    "gaia_image_gate_document", default=None
)
_GATE: contextvars.ContextVar[Optional[ImageGate]] = contextvars.ContextVar(
    "gaia_image_gate", default=None
)
#: The gate over a whole run, which decides about images past any file's own.
_RUN_GATE: contextvars.ContextVar[Optional[ImageGate]] = contextvars.ContextVar(
    "gaia_run_image_gate", default=None
)


@contextmanager
def image_gate(gate: Optional[ImageGate]) -> Iterator[None]:
    """Hold *gate* over everything this context runs; None leaves images ungated."""
    token = _GATE.set(gate)
    try:
        yield
    finally:
        _GATE.reset(token)


@contextmanager
def run_gate(gate: ImageGate) -> Iterator[None]:
    """Hold *gate* over a whole run: it decides about every image in it.

    A file's own gate inside the run still keeps that file's text on this PC.
    """
    token = _RUN_GATE.set(gate)
    try:
        yield
    finally:
        _RUN_GATE.reset(token)


def current_gate() -> Optional[ImageGate]:
    run = _RUN_GATE.get()
    return run if run is not None and run.in_force else _GATE.get()


def file_gate_open() -> bool:
    """Whether a gate narrower than the run's already covers this context."""
    return _GATE.get() is not None


def unattended_gate(ended: Callable[[], bool] = lambda: False) -> ImageGate:
    """The gate for a run nobody is asked about: a schedule, automation or goal.

    Its images go only to a reader on this PC or the image model the user
    picked in Settings, and to nobody once *ended*.
    """
    return ImageGate(standing=picked_in_settings, ended=ended, asks=False)


def own_reading_gate() -> ImageGate:
    """The gate for a file GAIA reads by itself, with nobody asked.

    Its images go only to a reader on this PC or the image model the user
    picked in Settings.
    """
    return ImageGate(standing=picked_in_settings, text_stays=True)


def images_withheld_from(
    model: Optional[str], base_url: Optional[str] = None
) -> Optional[str]:
    """Who this turn may not send an image to through *model*, or None if it may."""
    gate = current_gate()
    return gate.withheld_from(model, base_url) if gate is not None else None


def text_withheld_from(
    model: Optional[str], base_url: Optional[str] = None
) -> Optional[str]:
    """Who would get this document's text through *model*, or None if it may go."""
    for gate in (_RUN_GATE.get(), _GATE.get()):
        who = gate.text_withheld_from(model, base_url) if gate is not None else None
        if who:
            return who
    return None


@contextmanager
def reading_document() -> Iterator[None]:
    """Hold this over indexing one document, so its pages are told from another's."""
    gate = current_gate()
    if gate is None:
        yield
        return
    with gate.reading_document():
        yield
