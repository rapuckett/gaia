# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Whether a file a chat touched is inside the folders that chat may reach.

Shared by the document pane and Undo: both act on files a chat recorded, and
away from the PC both reach only the document roots and the chat's folders.
"""

from __future__ import annotations

import os
import stat
from pathlib import Path
from typing import Any, List

from gaia.logger import get_logger
from gaia.security import protected_directory_of, read_block

from . import session_environment
from .database import ChatDatabase
from .utils import document_roots

logger = get_logger(__name__)


class PathRefused(Exception):
    """A file the caller may not reach; *code* is a stable name for it."""

    def __init__(self, status: int, code: str, detail: str):
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def granted_folders(db: ChatDatabase, session_id: str) -> List[str]:
    """The folders this chat was given, home or not."""
    session = db.get_session(session_id)
    if session is None:
        return []
    scope = session_environment.describe(db, session)
    return [entry["path"] for entry in scope["folders"]]


#: Set in every Windows reparse tag that redirects to another name: symbolic
#: links, junctions, WSL links. Cloud-file placeholders don't carry it.
_NAME_SURROGATE_BIT = 0x20000000


def is_link(path: Any) -> bool:
    try:
        st = os.lstat(path)
    except OSError as e:
        # A folder that can't be inspected might be a link: refuse, don't guess.
        logger.debug("Treating %s as a link: %s", path, e)
        return True
    return stat.S_ISLNK(st.st_mode) or bool(
        getattr(st, "st_reparse_tag", 0) & _NAME_SURROGATE_BIT
    )


def linked(raw: Path) -> bool:
    """Whether any folder on *raw*'s path is a link or junction."""
    parent = Path(os.path.abspath(raw)).parent
    return any(is_link(str(folder)) for folder in (parent, *parent.parents))


def checked(raw: Path, folders: List[str], away: bool = False) -> Path:
    """*raw* resolved, once it is safe to act on; raises :class:`PathRefused`.

    Inside the document roots or a folder the chat was given, the resolved
    file counts. Elsewhere only the very path the chat wrote does, so a folder
    swapped for a link since the write can't point the caller at another file.
    Away from the PC (a paired device or the tunnel), only the roots and the
    chat's folders count.
    """
    if raw.is_symlink():
        raise PathRefused(400, "symlink", "Symbolic links are not opened here.")
    resolved = raw.resolve(strict=False)
    shown = any(resolved.is_relative_to(root) for root in document_roots()) or any(
        session_environment.within(str(resolved), folder) for folder in folders
    )
    if not shown and (away or linked(raw)):
        raise PathRefused(
            403, "outside", "That document is outside the folders GAIA shows."
        )
    blocked, _ = read_block(str(resolved))
    if blocked or protected_directory_of(str(resolved)):
        raise PathRefused(
            403,
            "protected",
            "This file holds credentials or system settings, so GAIA won't open it.",
        )
    return resolved
