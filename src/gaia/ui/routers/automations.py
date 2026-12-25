# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Settings › Abilities › Automations: what GAIA runs on its own, and what that told the user.

Reads and writes the same store as ``gaia automation`` (``gaia.automations.
store``), so the app, the terminal and chat always show the same list. A
change made here is the user's own click, so it asks nothing further.

The PC and an allowed paired device may list, pause, resume and remove, as the
desktop does; mobile access and another computer may not, since a trigger's
check is a command that runs on this PC and its prompts can carry private
detail. Nothing here adds or edits one: that is chat's job. What automations
delivered (``/deliveries``) is the PC's alone.
"""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request

from gaia.automations import files, store
from gaia.logger import get_logger

from ..database import ChatDatabase
from ..dependencies import get_db
from ..models import WireModel
from ..security import (
    is_local_pc,
    require_local_pc,
    require_pc_or_allowed_device,
    require_ui_header,
)

log = get_logger(__name__)

router = APIRouter(
    prefix="/api/automations",
    tags=["automations"],
    dependencies=[Depends(require_pc_or_allowed_device)],
)

HEARTBEAT_NAME = "heartbeat"

#: What a paired device may do: the desktop's own buttons. Any other action stays PC-only.
DEVICE_ACTIONS = frozenset({"pause", "resume"})


def device_action_allowed(request: Request, action: str) -> None:
    """Refuse a device an action outside ``DEVICE_ACTIONS``, as a PC-only route would."""
    if action not in DEVICE_ACTIONS:
        require_local_pc(request)


class AutomationRow(WireModel):
    """One automation, in raw values the app words and formats itself."""

    id: str
    name: str
    #: One of ``store.KINDS``; the file is not checked on load, so not narrowed here.
    kind: str
    heartbeat: bool
    paused: bool
    every_seconds: int
    next_at: float
    last_run_at: float
    runs: int
    prompt: str
    say: str
    check: str
    quiet: str
    days: str
    failures: int


class AutomationList(WireModel):
    """Every automation; ``delivers`` is always true now the app delivers them."""

    automations: List[AutomationRow]
    delivers: Optional[bool]


class AutomationDeliveryRow(WireModel):
    """One message an automation delivered in the app."""

    id: str
    name: str
    #: One of ``store.KINDS``; "" for a notice from GAIA itself.
    kind: str
    text: str
    due_at: float
    delivered_at: float
    late: bool
    failed: bool
    #: The chat it is a message in; null when it is a notification.
    session_id: Optional[str]
    announced: bool
    read: bool


class AutomationDeliveryList(WireModel):
    deliveries: List[AutomationDeliveryRow]


class DeliveryMarked(WireModel):
    """``first`` is false when it was marked before, e.g. by another window."""

    first: bool


def _row(item: store.Automation) -> Dict[str, Any]:
    """Raw values; the app words and formats them in the user's language."""
    item = store.readable(item)
    return {
        "id": item.id,
        "name": item.name,
        "kind": item.kind,
        "heartbeat": item.kind == store.KIND_ALERT
        and item.name.strip().lower() == HEARTBEAT_NAME,
        "paused": item.paused,
        "every_seconds": item.every_seconds,
        "next_at": item.next_at,
        "last_run_at": item.last_run_at,
        "runs": item.runs,
        "prompt": item.prompt,
        "say": item.say,
        "check": item.check,
        "quiet": item.quiet,
        "days": item.days,
        "failures": item.failures,
    }


_MARKS = {"announce": "announced", "read": "read", "dismiss": "dismissed"}


@router.get(
    "/deliveries",
    dependencies=[Depends(require_local_pc)],
    response_model=AutomationDeliveryList,
    response_model_exclude_unset=True,
)
def list_deliveries(db: ChatDatabase = Depends(get_db)) -> Dict[str, Any]:
    fields = AutomationDeliveryRow.model_fields
    return {
        "deliveries": [
            {k: v for k, v in row.items() if k in fields}
            for row in db.automation_deliveries()
        ]
    }


@router.post(
    "/deliveries/{delivery_id}/{mark}",
    dependencies=[Depends(require_local_pc), Depends(require_ui_header)],
    response_model=DeliveryMarked,
    response_model_exclude_unset=True,
)
def mark_delivery(
    delivery_id: str,
    mark: Literal["announce", "read", "dismiss"],
    db: ChatDatabase = Depends(get_db),
) -> Dict[str, Any]:
    return {"first": db.mark_automation_delivery(delivery_id, _MARKS[mark])}


DEVICE_STORE_ERROR = (
    "GAIA couldn't read its automations on the PC. "
    "Open Settings \u203a Abilities \u203a Automations on the PC to see why."
)


def _store_failure(request: Request, e: files.StateFileError) -> HTTPException:
    """A 500 whose detail names the PC's file path only for the PC itself."""
    if is_local_pc(request):
        return HTTPException(status_code=500, detail=str(e))
    log.error("Automations store unreadable: %s", e, exc_info=True)
    return HTTPException(status_code=500, detail=DEVICE_STORE_ERROR)


def _load(request: Request):
    try:
        return store.load()
    except files.StateFileError as e:
        raise _store_failure(request, e) from e


@router.get("", response_model=AutomationList, response_model_exclude_unset=True)
def list_automations(request: Request) -> Dict[str, Any]:
    items = _load(request)
    return {"automations": [_row(a) for a in items], "delivers": True}


@router.post(
    "/{ref}/{action}",
    dependencies=[Depends(require_ui_header), Depends(device_action_allowed)],
    response_model=AutomationRow,
    response_model_exclude_unset=True,
)
def set_automation(
    request: Request, ref: str, action: Literal["pause", "resume"]
) -> Dict[str, Any]:
    try:
        item = store.update(ref, paused=action == "pause")
    except store.AutomationError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except files.StateFileError as e:
        raise _store_failure(request, e) from e
    return _row(item)


@router.delete(
    "/{ref}",
    dependencies=[Depends(require_ui_header)],
    response_model=AutomationRow,
    response_model_exclude_unset=True,
)
def remove_automation(request: Request, ref: str) -> Dict[str, Any]:
    try:
        item = store.remove(ref)
    except store.AutomationError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except files.StateFileError as e:
        raise _store_failure(request, e) from e
    return _row(item)
