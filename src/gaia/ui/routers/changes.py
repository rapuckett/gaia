# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""List, review and undo the file changes each turn made.

The snapshots live with the agent under ``<gaia_home>/snapshots``, so any
client — the Agent UI or the terminal UI — can offer undo through these
endpoints.
"""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, model_validator

from gaia.agents.base import file_snapshots
from gaia.agents.tools.protected_folders import (
    ASKING,
    DENIED,
    macos_access,
    macos_guarded_folder,
)
from gaia.config import GaiaConfig, GaiaConfigError
from gaia.logger import get_logger

from .. import artifacts, chat_folders, session_git
from ..database import ChatDatabase
from ..dependencies import get_db, get_document_locks, require_session
from ..devices.changes import folder_label, record_device_change
from ..models import WireModel
from ..security import (
    audit_approval,
    detail_for,
    hide_pc_folders,
    is_local_pc,
    open_to_devices,
)
from ..sse_handler import mcp_server_label

logger = get_logger(__name__)

router = APIRouter(tags=["changes"])

#: Why a paired device's undo was refused; the apps translate these.
UNDO_OUTSIDE_FOLDERS = "undo_outside_folders"
UNDO_FORCE_ON_PC = "undo_force_on_pc"
UNDO_UNSAFE_RECORD = "undo_unsafe_record"
UNDO_PARTIAL = "undo_partial"
UNDO_UNKNOWN_ORIGINAL = "undo_unknown_original"

_OUTSIDE_FOLDERS_MESSAGE = (
    "Some of these files are outside this chat's folders, so you can only undo "
    "these changes on your PC."
)
_FORCE_ON_PC_MESSAGE = "Undoing over later changes only works on your PC."
_UNSAFE_RECORD_MESSAGE = "GAIA can't undo this safely, so it changed nothing."

#: Fields that may spell out a PC path, hidden from anyone away from the PC.
_PATH_FIELDS = frozenset(
    {
        "path",
        "paths",
        "restored",
        "removed",
        "brought_back",
        "not_changed",
        "kept_folders",
        "kept_copies",
        "detail",
        "message",
    }
)


class UndoRequest(BaseModel):
    force: bool = Field(
        False,
        description="Undo even files changed after the turn. Those versions are saved.",
    )
    original_paths: List[str] = Field(
        default_factory=list,
        description="For these recorded files only, restore the version from before the turn, or the chat, instead of the re-read one.",
    )


class UndoSettings(BaseModel):
    retention_days: int = Field(..., ge=1, le=365)
    max_mb: int = Field(..., ge=10, le=100_000)


class UndoSettingsResponse(WireModel):
    """The undo history limits and how much of it is used."""

    retention_days: int
    max_mb: int
    used_bytes: int
    turns: int
    path: str


FileChange = Literal["edited", "created", "deleted"]


class UntrackedWork(WireModel):
    """Work that may have changed files without GAIA keeping a copy."""

    kind: str
    detail: str
    paths: List[str]
    #: Absent from turns recorded before it was kept.
    may_write: Optional[bool] = None
    #: The call ended without saying whether it happened.
    uncertain: Optional[bool] = None

    @model_validator(mode="after")
    def _name_the_connector(self):
        """``mcp-slack: tool`` is recorded; the step list says Slack."""
        server, sep, tool = self.detail.partition(": ")
        if self.kind == "mcp" and sep:
            self.detail = f"{mcp_server_label(server)}: {tool}"
        return self


class TurnFileChange(WireModel):
    path: str
    #: ``pending`` while the turn still runs.
    change: Literal["edited", "created", "deleted", "pending"]
    tool: Optional[str]
    turn_start: Optional[Literal["restore", "remove"]] = None


class TurnChanges(WireModel):
    """One turn's file changes."""

    turn_id: str
    session_id: str
    message_id: Optional[int]
    started_at: str
    finished_at: Optional[str]
    restored_at: Optional[str]
    files: List[TurnFileChange]
    untracked: List[UntrackedWork]
    incomplete: bool


class TurnChangesList(WireModel):
    """Every turn in the session that changed files, oldest first."""

    turns: List[TurnChanges]


class FileDiff(WireModel):
    path: str
    change: Literal["edited", "created", "deleted", "pending"]
    unified: str
    binary: bool
    too_large: bool
    truncated: bool
    before_size: int
    after_size: int


class TurnDiff(WireModel):
    """What the turn did to each file, as unified diffs."""

    turn_id: str
    files: List[FileDiff]


class UndoResult(WireModel):
    """What undoing the turn put back, removed, and could not account for."""

    turn_id: str
    restored: List[str]
    removed: List[str]
    #: The files in ``restored`` that the turn had deleted.
    brought_back: List[str]
    #: How many files were already as they were before, so nothing was written.
    unchanged: int = 0
    kept_folders: List[str]
    #: Saved versions the undo did not put back.
    kept_copies: List[str]
    untracked: List[UntrackedWork]
    incomplete: bool


class UndoAllResult(WireModel):
    """What undoing every turn of the chat put back, removed, and could not account for."""

    turn_ids: List[str]
    restored: List[str]
    removed: List[str]
    #: The files in ``restored`` that the turn had deleted.
    brought_back: List[str]
    #: How many files were already as they were before, so nothing was written.
    unchanged: int = 0
    kept_folders: List[str]
    kept_copies: List[str]
    untracked: List[UntrackedWork]
    incomplete: bool


class ChatFileChange(WireModel):
    """A file from before the chat's first turn to after its last."""

    path: str
    change: FileChange
    unified: str
    binary: bool
    too_large: bool
    truncated: bool
    additions: Optional[int]
    deletions: Optional[int]
    before_size: int
    after_size: int
    message_ids: List[int]
    changed_since: Optional[str]
    turn_start: Optional[Literal["restore", "remove"]] = None


class ChangeTotals(WireModel):
    files: int
    additions: int
    deletions: int
    uncounted: int


class SessionChanges(WireModel):
    """Every file the chat changed; ``pending`` while a turn still runs."""

    files: List[ChatFileChange]
    totals: ChangeTotals
    turns: int
    pending: bool
    untracked: List[UntrackedWork]
    incomplete: bool


class GitDraft(WireModel):
    title: str
    body: str


class GitRepo(WireModel):
    """A repository holding the chat's changes, with a drafted message."""

    root: str
    branch: str
    remote: Optional[str]
    default_branch: Optional[str]
    gh: bool
    files: List[str]
    uncommitted: List[str]
    ignored: List[str]
    draft: GitDraft
    pr_blocked: Optional[str]


class SessionGit(WireModel):
    """The chat's repositories; ``reason`` says why git is unavailable."""

    available: bool
    repos: List[GitRepo]
    reason: Optional[str] = None


class GitCommitResult(WireModel):
    root: str
    commit: str
    files: List[str]
    ignored: List[str]


class GitPullRequestResult(WireModel):
    root: str
    url: str


def _hide_paths(value, field: Optional[str] = None):
    if isinstance(value, dict):
        return {k: _hide_paths(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [_hide_paths(v, field) for v in value]
    if isinstance(value, str) and field in _PATH_FIELDS:
        return hide_pc_folders(value)
    return value


def _shown(request: Request, value):
    """*value* as the PC sees it; anyone else gets PC folders named, not spelled out."""
    return value if is_local_pc(request) else _hide_paths(value)


def _snapshot_http_error(
    e: file_snapshots.SnapshotError, request: Request
) -> HTTPException:
    if isinstance(e, file_snapshots.RestoreConflict):
        error = HTTPException(
            status_code=409,
            detail={"status": "conflict", "message": str(e), "conflicts": e.conflicts},
        )
    elif isinstance(e, file_snapshots.PartialUndo):
        error = HTTPException(
            status_code=409,
            detail={
                "status": UNDO_PARTIAL,
                "message": str(e),
                "put_back": len(e.put_back),
                "total": len(e.put_back) + len(e.not_changed),
                "not_changed": e.not_changed,
            },
        )
    elif isinstance(e, file_snapshots.UnsafeRecord):
        error = HTTPException(
            status_code=409,
            detail={"status": UNDO_UNSAFE_RECORD, "message": _UNSAFE_RECORD_MESSAGE},
        )
    elif isinstance(e, file_snapshots.UnknownOriginal):
        error = HTTPException(
            status_code=409,
            detail={"status": UNDO_UNKNOWN_ORIGINAL, "message": str(e)},
        )
    elif isinstance(e, file_snapshots.SnapshotNotFound):
        error = HTTPException(status_code=404, detail=str(e))
    else:
        error = HTTPException(status_code=409, detail=str(e))
    error.detail = _shown(request, {"detail": error.detail})["detail"]
    return error


def _device_refusal(code: str, message: str) -> HTTPException:
    """403 for an undo a paired device may not make; nothing was undone."""
    return HTTPException(
        status_code=403,
        detail={"status": code, "message": message, "restored": [], "removed": []},
    )


def _refuse_device_force(request: Request, force: bool) -> None:
    """Undo over later changes is the PC's alone."""
    if force and not is_local_pc(request):
        raise _device_refusal(UNDO_FORCE_ON_PC, _FORCE_ON_PC_MESSAGE)


def _refuse_away_undo(
    request: Request,
    db: ChatDatabase,
    session_id: str,
    turn_id: Optional[str],
    force: bool,
) -> None:
    """Hold an undo from away from the PC to the chat's folders, without force.

    Every file is checked before any is touched, so a refusal changes nothing.
    """
    if is_local_pc(request):
        return
    _refuse_device_force(request, force)
    try:
        paths = file_snapshots.undo_paths(session_id, turn_id)
    except file_snapshots.SnapshotError as e:
        raise _snapshot_http_error(e, request) from e
    folders = chat_folders.granted_folders(db, session_id)
    for path in paths:
        if not isinstance(path, str) or not path or "\x00" in path:
            raise _device_refusal(UNDO_OUTSIDE_FOLDERS, _OUTSIDE_FOLDERS_MESSAGE)
        try:
            chat_folders.checked(Path(path), folders, away=True)
        except chat_folders.PathRefused as e:
            logger.info("Undo from a device refused for %s: %s", path, e.code)
            raise _device_refusal(UNDO_OUTSIDE_FOLDERS, _OUTSIDE_FOLDERS_MESSAGE) from e


def _chosen_originals(
    request: Request, session_id: str, turn_id: Optional[str], chosen: List[str]
) -> List[str]:
    """The recorded files *chosen* names, for the undo that follows under the same locks.

    Away from the PC a file is known only by its shown path, so each must be the
    shown path of exactly one recorded file. It is compared, never expanded.
    """
    if not chosen or is_local_pc(request):
        return chosen
    recorded: dict = {}
    for path in file_snapshots.undo_paths(session_id, turn_id):
        recorded.setdefault(hide_pc_folders(path), []).append(path)
    if not recorded:
        return chosen  # The undo itself says there is nothing left.
    matches = [recorded.get(shown, []) for shown in chosen]
    if any(len(match) != 1 for match in matches):
        raise file_snapshots.UnknownOriginal(
            "No separate original for a selected file. Nothing was restored."
            if turn_id is None
            else "A selected file is not in this turn. Nothing was restored."
        )
    return [match[0] for match in matches]


def _note_device_undo(
    request: Request, kind: str, what: str, session_id: str, result: dict
) -> None:
    if is_local_pc(request):
        return
    audit_approval(request, what)
    record_device_change(
        request,
        kind,
        files=len(result["restored"]) + len(result["removed"]),
        session=session_id,
    )


def _refuse_if_user_edited(session_id: str, turns: list, request: Request) -> None:
    """409 when undoing *turns* would discard what the user typed during them.

    A save from the document pane during a turn becomes part of the state the
    turn records, so the snapshots alone cannot tell it from the agent's work.
    """
    conflicts = []
    for turn in turns:
        changed = {os.path.normcase(os.path.normpath(f["path"])) for f in turn["files"]}
        try:
            edited = artifacts.user_edits_during(
                session_id, turn.get("started_at"), turn.get("finished_at")
            )
        except (OSError, ValueError) as e:
            raise HTTPException(
                status_code=500,
                detail=detail_for(
                    request,
                    f"Could not read which files you edited during this chat: {e}",
                ),
            ) from e
        for path in edited:
            key = os.path.normcase(os.path.normpath(path))
            if key in changed and not any(c["path"] == path for c in conflicts):
                conflicts.append(
                    {"path": path, "reason": "you edited it while GAIA was working"}
                )
    if not conflicts:
        return
    names = ", ".join(c["path"] for c in conflicts[:5])
    more = f" and {len(conflicts) - 5} more" if len(conflicts) > 5 else ""
    detail = {
        "status": "conflict",
        "message": (
            f"You edited {len(conflicts)} file(s) while GAIA was working: "
            f"{names}{more}. Undoing would discard your edits too. "
            "Nothing was restored."
        ),
        "conflicts": conflicts,
    }
    raise HTTPException(status_code=409, detail=_shown(request, detail))


async def _list_turns(session_id: str, request: Request) -> list:
    try:
        return await asyncio.to_thread(file_snapshots.list_turns, session_id)
    except file_snapshots.SnapshotError as e:
        raise _snapshot_http_error(e, request) from e


def _refuse_if_macos_blocks(turns: list) -> None:
    """Answer now when macOS would hold an undo on its permission dialog.

    The undo runs in this process, which may lack the access the agent that
    made the change was given; its first read would then wait on the dialog
    for as long as nobody answers, holding the chat.
    """
    folders = {
        folder
        for turn in turns
        for entry in turn.get("files", [])
        if (folder := macos_guarded_folder(entry["path"])) is not None
    }
    if not folders:
        return
    access = macos_access(folders)
    home = Path.home().resolve()
    asking = sorted(
        f"~/{f.relative_to(home)}" for f, s in access.items() if s == ASKING
    )
    denied = sorted(
        f"~/{f.relative_to(home)}" for f, s in access.items() if s == DENIED
    )
    if asking:
        raise HTTPException(
            status_code=409,
            detail=(
                f"macOS is asking whether GAIA may use {', '.join(asking)}. Answer "
                "that dialog, then undo again."
            ),
        )
    if denied:
        raise HTTPException(
            status_code=409,
            detail=(
                f"macOS denied GAIA access to {', '.join(denied)}, so the change "
                "can't be undone. Allow it in System Settings > Privacy & Security "
                "> Files and Folders, then undo again."
            ),
        )


@router.get(
    "/api/sessions/{session_id}/changes",
    response_model=TurnChangesList,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def list_changes(
    session_id: str, request: Request, db: ChatDatabase = Depends(get_db)
):
    """Every turn in the session that changed files, oldest first."""
    require_session(db, session_id)
    try:
        turns = await asyncio.to_thread(file_snapshots.list_turns, session_id)
    except file_snapshots.SnapshotError as e:
        raise _snapshot_http_error(e, request) from e
    return _shown(request, {"turns": turns})


@router.get(
    "/api/sessions/{session_id}/changes/{turn_id}/diff",
    response_model=TurnDiff,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def diff_changes(
    session_id: str,
    turn_id: str,
    request: Request,
    db: ChatDatabase = Depends(get_db),
):
    """What the turn did to each file, as unified diffs."""
    require_session(db, session_id)
    try:
        files = await asyncio.to_thread(file_snapshots.diff_turn, session_id, turn_id)
    except file_snapshots.SnapshotError as e:
        raise _snapshot_http_error(e, request) from e
    return _shown(request, {"turn_id": turn_id, "files": files})


@router.post(
    "/api/sessions/{session_id}/changes/{turn_id}/undo",
    response_model=UndoResult,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def undo_changes(
    session_id: str,
    turn_id: str,
    body: UndoRequest,
    http_request: Request,
    db: ChatDatabase = Depends(get_db),
    document_locks: dict = Depends(get_document_locks),
):
    """Put every file the turn changed back as it was; all or nothing.

    From away from the PC, only files in the chat's folders, and never over
    changes made after the turn.
    """
    require_session(db, session_id)
    _refuse_device_force(http_request, body.force)
    turns = await _list_turns(session_id, http_request)
    mine = [t for t in turns if t["turn_id"] == turn_id]
    await asyncio.to_thread(_refuse_if_macos_blocks, mine)
    lock = http_request.app.state.session_locks.setdefault(session_id, asyncio.Lock())
    if lock.locked():
        raise HTTPException(
            status_code=409,
            detail="GAIA is still working in this chat. Undo once it finishes.",
        )
    async with lock:
        # The document lock covers the user-edit check and the restore. A save
        # from the pane waits for both instead of landing in the gap and being
        # silently undone.
        document_lock = document_locks.setdefault(session_id, asyncio.Lock())
        async with document_lock:
            await asyncio.to_thread(
                _refuse_away_undo, http_request, db, session_id, turn_id, body.force
            )
            if not body.force:
                await asyncio.to_thread(
                    _refuse_if_user_edited, session_id, mine, http_request
                )
            try:
                originals = await asyncio.to_thread(
                    _chosen_originals,
                    http_request,
                    session_id,
                    turn_id,
                    body.original_paths,
                )
                result = await asyncio.to_thread(
                    file_snapshots.restore_turn,
                    session_id,
                    turn_id,
                    body.force,
                    original_paths=originals,
                )
            except file_snapshots.SnapshotError as e:
                logger.warning("Undo of turn %s refused: %s", turn_id, e)
                raise _snapshot_http_error(e, http_request) from e
    _note_device_undo(
        http_request,
        "turnUndone",
        f"turn {turn_id} undone in chat {session_id}",
        session_id,
        result,
    )
    return _shown(http_request, result)


@router.get(
    "/api/sessions/{session_id}/changes/total",
    response_model=SessionChanges,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def session_changes(
    session_id: str, request: Request, db: ChatDatabase = Depends(get_db)
):
    """Every file the chat changed, before its first turn against after its last."""
    require_session(db, session_id)
    try:
        changes = await asyncio.to_thread(file_snapshots.session_changes, session_id)
    except file_snapshots.SnapshotError as e:
        raise _snapshot_http_error(e, request) from e
    return _shown(request, changes)


@router.post(
    "/api/sessions/{session_id}/changes/undo",
    response_model=UndoAllResult,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def undo_session_changes(
    session_id: str,
    body: UndoRequest,
    http_request: Request,
    db: ChatDatabase = Depends(get_db),
    document_locks: dict = Depends(get_document_locks),
):
    """Put every file the chat changed back as it was; all or nothing.

    From away from the PC, only files in the chat's folders, and never over
    changes made after the chat last touched them.
    """
    require_session(db, session_id)
    _refuse_device_force(http_request, body.force)
    turns = await _list_turns(session_id, http_request)
    live = [t for t in turns if not t.get("restored_at")]
    await asyncio.to_thread(_refuse_if_macos_blocks, live)
    lock = http_request.app.state.session_locks.setdefault(session_id, asyncio.Lock())
    if lock.locked():
        raise HTTPException(
            status_code=409,
            detail="GAIA is still working in this chat. Undo once it finishes.",
        )
    async with lock:
        document_lock = document_locks.setdefault(session_id, asyncio.Lock())
        async with document_lock:
            await asyncio.to_thread(
                _refuse_away_undo, http_request, db, session_id, None, body.force
            )
            if not body.force:
                await asyncio.to_thread(
                    _refuse_if_user_edited, session_id, live, http_request
                )
            try:
                originals = await asyncio.to_thread(
                    _chosen_originals,
                    http_request,
                    session_id,
                    None,
                    body.original_paths,
                )
                result = await asyncio.to_thread(
                    file_snapshots.restore_session,
                    session_id,
                    body.force,
                    original_paths=originals,
                )
            except file_snapshots.SnapshotError as e:
                logger.warning("Undo all in session %s refused: %s", session_id, e)
                raise _snapshot_http_error(e, http_request) from e
    _note_device_undo(
        http_request,
        "chatUndone",
        f"every change undone in chat {session_id}",
        session_id,
        result,
    )
    return _shown(http_request, result)


class CommitRequest(BaseModel):
    root: str
    message: str
    confirmed: bool = Field(
        False, description="True only after the user saw and confirmed the commit."
    )


class PullRequestRequest(BaseModel):
    root: str
    title: str
    body: str = ""
    confirmed: bool = Field(
        False, description="True only after the user saw and confirmed the PR."
    )


@router.get(
    "/api/sessions/{session_id}/changes/git",
    response_model=SessionGit,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def git_state(session_id: str, db: ChatDatabase = Depends(get_db)):
    """The git repositories holding the chat's changes, with drafted messages."""
    require_session(db, session_id)
    try:
        return await asyncio.to_thread(session_git.describe, db, session_id)
    except (session_git.GitActionError, file_snapshots.SnapshotError) as e:
        raise HTTPException(status_code=500, detail=str(e)) from e


async def _git_action(http_request: Request, session_id: str, fn, *args):
    lock = http_request.app.state.session_locks.setdefault(session_id, asyncio.Lock())
    if lock.locked():
        raise HTTPException(
            status_code=409,
            detail="GAIA is still working in this chat. Try again once it finishes.",
        )
    async with lock:
        try:
            return await asyncio.to_thread(fn, *args)
        except session_git.GitActionError as e:
            logger.warning("Git action in session %s refused: %s", session_id, e)
            raise HTTPException(status_code=400, detail=str(e)) from e


@router.post(
    "/api/sessions/{session_id}/changes/git/commit",
    response_model=GitCommitResult,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def git_commit(
    session_id: str,
    body: CommitRequest,
    http_request: Request,
    db: ChatDatabase = Depends(get_db),
):
    """Commit the chat's files in one repository; needs the user's confirmation."""
    require_session(db, session_id)
    result = await _git_action(
        http_request,
        session_id,
        session_git.commit,
        db,
        session_id,
        body.root,
        body.message,
        body.confirmed,
    )
    audit_approval(http_request, f"git commit in {body.root} from chat {session_id}")
    record_device_change(http_request, "gitCommitted", folder=folder_label(body.root))
    return result


@router.post(
    "/api/sessions/{session_id}/changes/git/pr",
    response_model=GitPullRequestResult,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def git_pull_request(
    session_id: str,
    body: PullRequestRequest,
    http_request: Request,
    db: ChatDatabase = Depends(get_db),
):
    """Push the branch and open a pull request; needs the user's confirmation."""
    require_session(db, session_id)
    result = await _git_action(
        http_request,
        session_id,
        session_git.create_pr,
        db,
        session_id,
        body.root,
        body.title,
        body.body,
        body.confirmed,
    )
    audit_approval(
        http_request,
        f"branch pushed and pull request opened in {body.root} from chat {session_id}",
    )
    record_device_change(http_request, "gitPullRequest", folder=folder_label(body.root))
    return result


def _settings_payload(request: Request) -> dict:
    config = GaiaConfig.load()
    used = file_snapshots.usage()
    return {
        "retention_days": config.undo_retention_days,
        "max_mb": config.undo_max_mb,
        "used_bytes": used["bytes"],
        "turns": used["turns"],
        "path": detail_for(request, used["path"]),
    }


@router.get(
    "/api/settings/undo",
    response_model=UndoSettingsResponse,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def get_undo_settings(http_request: Request):
    """How long and how much undo history is kept, and how much is used."""
    try:
        return await asyncio.to_thread(_settings_payload, http_request)
    except GaiaConfigError as e:
        raise HTTPException(
            status_code=500, detail=detail_for(http_request, str(e))
        ) from e


@router.put(
    "/api/settings/undo",
    response_model=UndoSettingsResponse,
    response_model_exclude_unset=True,
    dependencies=[Depends(open_to_devices)],
)
async def put_undo_settings(body: UndoSettings, http_request: Request):
    """Change the limits and trim history to fit them now.

    Shrinking the limits erases undo history, so a change from away from the
    PC is audited and listed in the device's changes.
    """

    def _apply() -> dict:
        GaiaConfig.save_key("undo_retention_days", body.retention_days)
        GaiaConfig.save_key("undo_max_mb", body.max_mb)
        file_snapshots.prune(body.retention_days, body.max_mb * 1024 * 1024)
        return _settings_payload(http_request)

    away = not is_local_pc(http_request)
    if away:
        # Before the trim: a failed trim may already have erased history.
        audit_approval(
            http_request,
            f"undo history limits set to {body.retention_days} days and "
            f"{body.max_mb} MB",
        )
    try:
        payload = await asyncio.to_thread(_apply)
    except (GaiaConfigError, OSError, file_snapshots.SnapshotError) as e:
        raise HTTPException(
            status_code=500, detail=detail_for(http_request, str(e))
        ) from e
    if away:
        record_device_change(
            http_request,
            "undoLimitsChanged",
            days=body.retention_days,
            mb=body.max_mb,
        )
    return payload
