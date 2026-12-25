# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Whether an image may go to a model outside this PC, in a turn started on a phone.

The host opens a gate around such a turn. With none open, nothing here refuses
or asks. The check sits in ``VLMClient``, where an image is about to be sent, so
every reader passes it; only the image tools ask, through :meth:`ImageGate.ask`.
"""

from __future__ import annotations

import contextvars
import threading
from contextlib import contextmanager
from typing import Callable, Iterator, Optional, Set, Tuple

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


class ImageGate:
    """The user's say over images for one turn."""

    def __init__(
        self,
        allowed_model: Optional[str] = None,
        agreed: Optional[Callable[[str], bool]] = None,
    ):
        """*allowed_model*, and any model *agreed* says yes to, are not asked about."""
        self._allowed: Set[str] = {allowed_model} if allowed_model else set()
        self._agreed = agreed or (lambda _model: False)
        self._refusal: Optional[str] = None
        # Proven once per turn, so a document's pages don't each read the model list.
        self._here: Set[Tuple[str, Optional[str]]] = set()
        # Held while asking, so two images at once are one question.
        self._lock = threading.RLock()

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

        *base_url* is the server it is sent through; None is the configured one.
        """
        if model and (
            model in self._allowed
            or self._is_here(model, base_url)
            or self._agreed(model)
        ):
            return None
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
            if self._refusal is None:
                answer = question(None if who == UNPLACED_READER else who)
                if answer is True and model:
                    self._allowed.add(model)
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


_GATE: contextvars.ContextVar[Optional[ImageGate]] = contextvars.ContextVar(
    "gaia_image_gate", default=None
)


@contextmanager
def image_gate(gate: Optional[ImageGate]) -> Iterator[None]:
    """Hold *gate* over everything this context runs; None leaves images ungated."""
    token = _GATE.set(gate)
    try:
        yield
    finally:
        _GATE.reset(token)


def current_gate() -> Optional[ImageGate]:
    return _GATE.get()


def images_withheld_from(
    model: Optional[str], base_url: Optional[str] = None
) -> Optional[str]:
    """Who this turn may not send an image to through *model*, or None if it may."""
    gate = _GATE.get()
    return gate.withheld_from(model, base_url) if gate is not None else None
