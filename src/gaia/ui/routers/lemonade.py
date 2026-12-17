# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""Which Lemonade Server GAIA uses — the Agent UI's "use my Lemonade" switch.

Same choice, same checks as ``gaia lemonade connect`` and ``gaia config set
lemonade_mode``: see :mod:`gaia.llm.lemonade_choice`. Switching tells a running
daemon, which stops GAIA's own server (or starts it again), and drops cached
agents so the next turn talks to the new server.
"""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from gaia.llm.lemonade_choice import (
    BAD_KEY,
    MODE_EXTERNAL,
    MODE_GAIA,
    NEEDS_KEY,
    NOT_LEMONADE,
    OK,
    TOO_OLD,
    UNREACHABLE,
)
from gaia.logger import get_logger

from ..devices.changes import record_device_change
from ..models import WireModel
from ..security import (
    audit_approval,
    is_local_pc,
    open_to_devices,
    principal,
    require_pc_or_allowed_device,
    require_ui_header,
)

logger = get_logger(__name__)

router = APIRouter(tags=["lemonade"])

#: What GAIA does on a server it does not own, shown before the user switches.
WHAT_GAIA_DOES = (
    "GAIA downloads and runs its models on your server. It leaves your "
    "server's settings and your own models as they are."
)


class LemonadeTarget(WireModel):
    """The Lemonade GAIA uses now, who chose it, and whether to offer a switch."""

    mode: Literal[MODE_GAIA, MODE_EXTERNAL]
    saved_mode: Optional[str]
    source: Literal["env", "config", "gaia"]
    base_url: Optional[str]
    saved_base_url: Optional[str]
    api_key_stored: bool
    env_url_ignored: Optional[str]
    env_override: Optional[str]
    gaia_installed: bool
    offer: bool
    what_gaia_does: str


class LemonadeTargetSwitched(LemonadeTarget):
    """The new target, and what the daemon did (None when none runs)."""

    daemon: Optional[Dict[str, Any]]


class LemonadeProbe(WireModel):
    """What answered at a URL, and whether GAIA can use it."""

    url: str
    status: Literal[OK, NEEDS_KEY, BAD_KEY, TOO_OLD, NOT_LEMONADE, UNREACHABLE]
    version: Optional[str]
    minimum: Optional[str]
    message: str


class LemonadeDetection(WireModel):
    """A Lemonade found on the default ports, and the ports that didn't answer in time."""

    found: Optional[LemonadeProbe]
    unchecked: List[str]


def _target() -> Dict[str, Any]:
    from gaia.config import GaiaConfigError
    from gaia.llm import lemonade_choice as choice
    from gaia.llm.lemonade_embedded import EmbeddedLemonade

    try:
        info = choice.describe()
    except (choice.LemonadeChoiceError, GaiaConfigError) as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    return {
        **info,
        "env_override": choice.env_override_note(),
        "gaia_installed": EmbeddedLemonade().is_installed(),
        # Nobody has chosen yet, and the environment isn't choosing for them.
        "offer": info["saved_mode"] is None and info["source"] != "env",
        "what_gaia_does": WHAT_GAIA_DOES,
    }


@router.get(
    "/api/lemonade/target",
    dependencies=[Depends(require_ui_header), Depends(open_to_devices)],
    response_model=LemonadeTarget,
    response_model_exclude_unset=True,
)
def get_target() -> Dict[str, Any]:
    """The Lemonade GAIA uses now, who chose it, and whether to offer a switch."""
    return _target()


# Probes local ports, so a cross-site GET must not reach it.
@router.get(
    "/api/lemonade/detect",
    dependencies=[Depends(require_ui_header), Depends(open_to_devices)],
    response_model=LemonadeDetection,
    response_model_exclude_unset=True,
)
def detect() -> Dict[str, Any]:
    """A Lemonade the user already runs on this PC's default ports, if any."""
    from gaia.llm.lemonade_choice import detect_lemonade

    detection = detect_lemonade()
    found = detection.found
    # "unchecked" ports didn't answer in time: the UI says so and offers a retry.
    return {
        "found": found.to_dict() if found else None,
        "unchecked": list(detection.unchecked),
    }


#: What a device sees when switching fails; the PC-side text can name config paths.
DEVICE_SWITCH_ERROR = (
    "GAIA couldn't switch servers on the PC. Open Settings › Advanced on the PC "
    "to see why."
)

#: Every failed check of a device's server reads the same, so no answer says
#: whether a host exists, a port is open, TLS failed or something else answered.
DEVICE_PROBE_ERROR = (
    "GAIA couldn't use a Lemonade Server at that address. Check the address and "
    "key, and that the PC running GAIA can reach the server."
)

#: Asked of a device before it points GAIA at another server.
DEVICE_CONFIRM_REQUIRED = (
    "This points GAIA on the PC at your own Lemonade Server, and GAIA's own "
    "server stops. Confirm to go ahead."
)


SERVER_NEEDS_KEY = "server_needs_key"


def _probe_detail(
    message: str, shown: Optional[str], probed: Optional[str]
) -> Dict[str, Any]:
    """The 422 body; a rejected key also carries ``code`` so clients needn't parse text."""
    from gaia.llm import lemonade_choice as choice

    detail: Dict[str, Any] = {"message": message, "status": shown}
    if probed in (choice.NEEDS_KEY, choice.BAD_KEY):
        detail["code"] = SERVER_NEEDS_KEY
    return detail


def _switch_failed(request: Request, status: int, detail: Any) -> HTTPException:
    if is_local_pc(request):
        return HTTPException(status_code=status, detail=detail)
    logger.error("Lemonade switch from %s failed: %s", principal(request), detail)
    return HTTPException(status_code=status, detail=DEVICE_SWITCH_ERROR)


class TargetRequest(BaseModel):
    """``mode`` "gaia" or "external"; the URL and key only for "external".

    ``confirm`` must be true for a paired device's switch to "external".
    """

    mode: str
    base_url: Optional[str] = None
    api_key: Optional[str] = None
    confirm: bool = False


def _use_external_from_device(request: Request, body: TargetRequest) -> None:
    """``use_external`` for a device: every probe failure reads the same."""
    from gaia.llm import lemonade_choice as choice

    from ..devices.prompts import limit_device_rate

    if not body.confirm:
        raise HTTPException(status_code=409, detail=DEVICE_CONFIRM_REQUIRED)
    # Each try dials a host the device chose; the limit keeps it from sweeping a network.
    limit_device_rate(request, "lemonadeExternal")
    # Checks only the text the device sent, so its own wording is safe to show.
    choice.normalize_external_url(body.base_url)
    try:
        choice.use_external(body.base_url, body.api_key)
    except choice.LemonadeChoiceError as e:
        logger.warning(
            "Lemonade server from %s refused (%s): %s",
            principal(request),
            e.status or "not saved",
            e,
        )
        raise HTTPException(
            status_code=422, detail=_probe_detail(DEVICE_PROBE_ERROR, None, e.status)
        ) from e


@router.post(
    "/api/lemonade/target",
    dependencies=[Depends(require_ui_header), Depends(require_pc_or_allowed_device)],
    response_model=LemonadeTargetSwitched,
    response_model_exclude_unset=True,
)
def set_target(request: Request, body: TargetRequest) -> Dict[str, Any]:
    """Switch servers. Nothing is saved unless the user's server checks out.

    A paired device's switch to "external" needs ``confirm``, and any failed
    check of its server answers one generic message.
    """
    from gaia.config import GaiaConfigError
    from gaia.daemon.errors import DaemonError
    from gaia.llm import lemonade_choice as choice

    on_pc = is_local_pc(request)
    try:
        previous_mode = choice.saved_mode()
        over_env = body.mode == choice.MODE_GAIA and choice.configured_source() == "env"
        if body.mode == choice.MODE_EXTERNAL:
            if not (body.base_url or "").strip():
                raise choice.LemonadeChoiceError(
                    "Enter your Lemonade Server's address, e.g. "
                    "http://localhost:13305."
                )
            if on_pc:
                choice.use_external(body.base_url, body.api_key)
            else:
                _use_external_from_device(request, body)
        elif not over_env:
            # Over LEMONADE_BASE_URL it is saved with the switch, so a failed start undoes both.
            choice.set_mode(body.mode)
    except choice.LemonadeChoiceError as e:
        raise HTTPException(
            status_code=422, detail=_probe_detail(str(e), e.status, e.status)
        ) from e
    except GaiaConfigError as e:
        raise _switch_failed(request, 409, str(e)) from e
    if body.mode != MODE_GAIA:
        # Saved now; a daemon that doesn't follow can't undo it.
        _note_switch(request, body.mode)

    _drop_cached_agents()
    applied = None
    try:
        if over_env:
            applied = choice.switch_to_gaia_over_env()
        elif body.mode == choice.MODE_GAIA:
            applied = choice.apply_gaia_switch(previous_mode)
        else:
            applied = choice.apply_to_daemon()
    except GaiaConfigError as e:
        raise _switch_failed(request, 409, str(e)) from e
    except DaemonError as e:
        if body.mode != choice.MODE_GAIA:
            raise _switch_failed(
                request, 502, f"Saved, but the GAIA daemon did not switch: {e}"
            ) from e
        # The previous mode is back: never report "GAIA's own" unless it runs.
        _drop_cached_agents()
        raise _switch_failed(
            request,
            502,
            f"GAIA could not switch to its own Lemonade Server: {e} "
            "Nothing was changed.",
        ) from e
    if body.mode == MODE_GAIA:
        # A failed switch to GAIA's own puts the previous one back, so only now.
        _note_switch(request, body.mode)
    return {**_target(), "daemon": applied}


def _note_switch(request: Request, mode: str) -> None:
    """Audit and list a device's saved switch; the PC's is neither."""
    if is_local_pc(request):
        return
    if mode == MODE_GAIA:
        audit_approval(request, "Lemonade Server switched to GAIA's own")
    else:
        audit_approval(request, "Lemonade Server switched to the user's own")
    record_device_change(request, "serverTarget", mode=mode)


def _drop_cached_agents() -> None:
    """Cached agents and the model manager point at the old server."""
    from gaia.llm.lemonade_manager import LemonadeManager

    from .._chat_helpers import evict_all_session_agents

    evicted = evict_all_session_agents()
    LemonadeManager.reset()
    logger.info("Lemonade switched; dropped %d cached agent(s)", evicted)
