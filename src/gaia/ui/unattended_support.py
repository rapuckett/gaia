# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Whether the agent on this PC can leave an unattended run's images unread.

One too old to be told ends the run with an error instead, so the apps promise
"it goes on without them" only when this says so.
"""

from __future__ import annotations

import enum
import re
import threading
import time
from concurrent.futures import Future
from concurrent.futures import TimeoutError as FutureTimeoutError
from typing import Callable, Optional

from gaia.logger import get_logger

log = get_logger(__name__)

#: How long a caller waits for each answer, and how long one is kept.
_WAIT_SECONDS = 1.0
_KEEP_SECONDS = 30.0

#: The first release of each program that can. No gaiapy 0.3.15 is taken to:
#: builds of that number differ.
_FIRST_GAIAPY = "0.3.16"
_FIRST_GAIACPP = "0.28.0"


class _Can(enum.Enum):
    YES = "yes"
    NO = "no"
    NOT_RUNNING = "not running"


class _Question:
    """Asks *ask* on a thread and keeps a yes or no; anything else is asked again."""

    def __init__(self, ask: Callable[[], _Can]):
        self._ask = ask
        self._lock = threading.Lock()
        self._asked_at = 0.0
        self._reply: Optional["Future[Optional[_Can]]"] = None

    def answer(self) -> Optional[_Can]:
        """The answer; None when there is none, or none in time."""
        with self._lock:
            if self._reply is None or self._is_stale(self._reply):
                self._asked_at = time.monotonic()
                self._reply = self._ask_on_a_thread()
            reply = self._reply
        try:
            return reply.result(timeout=_WAIT_SECONDS)
        except FutureTimeoutError:
            return None

    def forget(self) -> None:
        with self._lock:
            self._reply = None

    def _is_stale(self, reply: "Future[Optional[_Can]]") -> bool:
        if not reply.done():
            return False
        kept_for = time.monotonic() - self._asked_at
        settled = reply.result() in (_Can.YES, _Can.NO)
        return not settled or kept_for > _KEEP_SECONDS

    def _ask_on_a_thread(self) -> "Future[Optional[_Can]]":
        reply: "Future[Optional[_Can]]" = Future()

        def ask() -> None:
            try:
                reply.set_result(self._ask())
            except Exception as exc:  # noqa: BLE001 - reported as can't tell
                log.warning("Can't tell whether the agent holds images back: %s", exc)
                reply.set_result(None)

        threading.Thread(
            target=ask, name="gaia-unattended-support", daemon=True
        ).start()
        return reply


def _running_agent_can() -> _Can:
    """What the running agent says. Raises when it doesn't answer."""
    from gaia.ui._chat_helpers import (
        FLAGSHIP_AGENT_ID,
        _should_relay_to_sidecar,
        get_agent_registry,
    )
    from gaia.ui.sidecar import daemon_client
    from gaia.ui.sidecar.profiles import image_consent_supported, profile_for

    if not _should_relay_to_sidecar(FLAGSHIP_AGENT_ID, get_agent_registry()):
        return _Can.YES
    handle = daemon_client.running_handle(FLAGSHIP_AGENT_ID)
    if handle is None:
        return _Can.NOT_RUNNING
    if image_consent_supported(profile_for(FLAGSHIP_AGENT_ID), handle.api_version):
        return _Can.YES
    told = handle.proxy().capabilities()
    can = told.get("image_consent") is True or told.get("vision_model") is True
    return _Can.YES if can else _Can.NO


def _installed_agent_can() -> _Can:
    """Whether the installed agent's version can; no when it has none GAIA can read."""
    from gaia.daemon.sidecars import fetch, spec
    from gaia.hub.catalog import compare_versions

    agent = fetch.FLAGSHIP_AGENT_ID
    program = fetch.pinned_flagship() or fetch.chosen_flagship()
    python = program == fetch.PYTHON_FLAGSHIP
    if (
        python
        and spec.resolve_caller_mode(agent) == "dev"
        and spec.dev_mode_applies(agent)
    ):
        return _Can.YES  # it runs from this same source
    version = fetch.installed_flagship_version(program)
    if not version or not re.match(r"\d+\.\d+\.\d+", version):
        return _Can.NO
    first = _FIRST_GAIAPY if python else _FIRST_GAIACPP
    return _Can.YES if compare_versions(version, first) >= 0 else _Can.NO


_running = _Question(_running_agent_can)
_installed = _Question(_installed_agent_can)


def agent_holds_images() -> bool:
    """True when the agent can: the running one says so, or, with none running, the
    installed one's version does.

    False while GAIA can't tell, as when a running agent is slow or fails to
    answer. Starts no agent for a chat; to learn the version of a gaiacpp whose
    download left no record, it runs it once with ``--version``.
    """
    can = _running.answer()
    if can is _Can.NOT_RUNNING:
        can = _installed.answer()
    return can is _Can.YES


def forget() -> None:
    """Ask again the next time."""
    _running.forget()
    _installed.forget()
