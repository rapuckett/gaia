# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Whether the agent on this PC can leave an unattended run's images unread.

One too old to be told ends the run with an error instead, so the apps promise
"it goes on without them" only when this says so.
"""

from __future__ import annotations

import threading
import time
from concurrent.futures import Future
from concurrent.futures import TimeoutError as FutureTimeoutError
from typing import Optional, Tuple

from gaia.logger import get_logger

log = get_logger(__name__)

#: How long a caller waits for the agent's answer, and how long one is kept.
_WAIT_SECONDS = 1.0
_KEEP_SECONDS = 30.0

_lock = threading.Lock()
_asked: Optional[Tuple[float, "Future[bool]"]] = None


def agent_holds_images() -> bool:
    """True once the agent said so; False while GAIA can't tell.

    Never starts the agent: one that isn't running gives no answer.
    """
    global _asked  # pylint: disable=global-statement
    with _lock:
        now = time.monotonic()
        if _asked is None or (_asked[1].done() and now - _asked[0] > _KEEP_SECONDS):
            _asked = (now, _ask_on_a_thread())
        answer = _asked[1]
    try:
        return answer.result(timeout=_WAIT_SECONDS)
    except FutureTimeoutError:
        return False


def forget() -> None:
    """Ask again the next time."""
    global _asked  # pylint: disable=global-statement
    with _lock:
        _asked = None


def _ask_on_a_thread() -> "Future[bool]":
    answer: "Future[bool]" = Future()

    def ask() -> None:
        try:
            answer.set_result(_ask())
        except Exception as exc:  # noqa: BLE001 - an unknown answer is a no
            log.warning("Can't tell whether the agent holds images back: %s", exc)
            answer.set_result(False)

    threading.Thread(target=ask, name="gaia-unattended-support", daemon=True).start()
    return answer


def _ask() -> bool:
    from gaia.ui._chat_helpers import (
        FLAGSHIP_AGENT_ID,
        _should_relay_to_sidecar,
        get_agent_registry,
    )
    from gaia.ui.sidecar import daemon_client
    from gaia.ui.sidecar.profiles import image_consent_supported, profile_for

    if not _should_relay_to_sidecar(FLAGSHIP_AGENT_ID, get_agent_registry()):
        return True
    handle = daemon_client.running_handle(FLAGSHIP_AGENT_ID)
    if handle is None:
        return False
    if image_consent_supported(profile_for(FLAGSHIP_AGENT_ID), handle.api_version):
        return True
    told = handle.proxy().capabilities()
    return told.get("image_consent") is True or told.get("vision_model") is True
