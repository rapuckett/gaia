# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Which model ids Lemonade has listed with a recipe that runs on its own machine.

An id alone can't say where a model runs: ``Qwen3.5-9B-GGUF`` and
``opencode.big-model`` look alike, and a plain name can be a router that
forwards to a cloud. Only Lemonade's model list settles it, so every list read
is remembered here, and the ids it confirmed are kept in ``local_models.json``
so the answer survives a restart with Lemonade stopped.
"""

from __future__ import annotations

import json
import os
import tempfile
import threading
from pathlib import Path
from typing import Any, Dict, FrozenSet, Iterable, Optional

from gaia.logger import get_logger

log = get_logger(__name__)

_FILE_NAME = "local_models.json"

_lock = threading.Lock()
# The last list read: id -> whether every entry with that id runs locally.
_listed: Dict[str, bool] = {}
_saved: Dict[str, Any] = {"key": None, "ids": frozenset()}


def _path() -> Path:
    from gaia.config import gaia_home

    return gaia_home() / _FILE_NAME


def _norm(model_id: str) -> str:
    """Lemonade ignores case and the ``user.`` prefix when it matches names."""
    name = model_id.strip().lower()
    return name[len("user.") :] if name.startswith("user.") else name


def _saved_ids() -> FrozenSet[str]:
    """The ids kept on disk; re-read only when the file changes."""
    path = _path()
    try:
        stat = path.stat()
    except FileNotFoundError:
        return frozenset()
    key = (str(path), stat.st_mtime_ns, stat.st_size)
    if _saved["key"] != key:
        ids: FrozenSet[str] = frozenset()
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
            ids = frozenset(i for i in doc["local"] if isinstance(i, str))
        except (OSError, ValueError, KeyError, TypeError) as e:
            # Nothing is confirmed then; the next list read writes it again.
            log.warning("Ignoring unreadable %s: %s", path, e)
        _saved.update(key=key, ids=ids)
    return _saved["ids"]


def _save(ids: FrozenSet[str]) -> None:
    from gaia.utils.file_lock import replace_retrying

    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(
        dir=str(path.parent), prefix=f".{_FILE_NAME}.", suffix=".tmp"
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump({"local": sorted(ids)}, f, indent=2)
            f.write("\n")
        replace_retrying(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def record(entries: Iterable[Any]) -> None:
    """Remember what one model list says about where each model runs."""
    from gaia.llm.local_only import is_local_recipe

    listed: Dict[str, bool] = {}
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
            continue
        if not entry.get("recipe") and not entry.get("cloud_provider"):
            continue  # says nothing about where it runs
        name = _norm(entry["id"])
        local = is_local_recipe(entry.get("recipe")) and not entry.get("cloud_provider")
        listed[name] = listed.get(name, True) and local
    global _listed  # pylint: disable=global-statement
    with _lock:
        _listed = listed
        try:
            before = _saved_ids()
            here = {name for name, local in listed.items() if local}
            after = (before | here) - (listed.keys() - here)
            if after != before:
                _save(frozenset(after))
        except OSError as e:
            log.warning("Could not save which models run on this PC: %s", e)


def runs_here(model_id: str) -> Optional[bool]:
    """Whether Lemonade has listed *model_id* as running on its own machine.

    None when no list has said. Never contacts Lemonade.
    """
    name = _norm(model_id)
    local = _listed.get(name)
    if local is not None:
        return local
    try:
        return True if name in _saved_ids() else None
    except OSError as e:
        log.warning("Could not read which models run on this PC: %s", e)
        return None
