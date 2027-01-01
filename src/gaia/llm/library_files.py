# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Who may read the images of a file in the user's document library.

The library and the agent that opens its files in a chat both decide here:
an unchanged file added for a named reader goes to that reader only, any other
to a reader on this PC or the image model picked in Settings.
"""

from __future__ import annotations

import hashlib
import os
import re
import threading
import time
from collections import OrderedDict
from typing import Any, Callable, Dict, Iterable, List, Optional, Set, Tuple

from gaia.llm.image_gate import (
    MAYBE,
    ImageGate,
    in_gated_run,
    own_reading_gate,
)
from gaia.logger import get_logger

log = get_logger(__name__)

#: The reader of an add nobody had to be asked about: images stay on this PC.
THIS_PC = "this_pc"

_SHA256 = re.compile(r"[0-9a-f]{64}")

#: The SHA-256 of files read before, each with what its file looked like then.
_known_content: "OrderedDict[str, Tuple[Any, str]]" = OrderedDict()
_known_lock = threading.Lock()
_KNOWN_FILES = 4096
#: An edit on Windows can leave size and times as they were, creation time included.
_TIMES_SHOW_EDITS = os.name != "nt"
#: A file changed this recently may change again without its times showing it.
_SETTLED_NS = 2_000_000_000


def network_of(provider: str) -> Optional[str]:
    """Where a provider the user added is; None for any other, or when unsaid."""
    from gaia.config import GaiaConfigError
    from gaia.llm import cloud_providers

    try:
        return cloud_providers.network_of(provider)
    except GaiaConfigError as exc:
        log.warning("Can't tell where provider %s is: %s", provider, exc)
        return None


def provider_key(provider: str) -> str:
    """What a yes to *provider* is kept under. Mirrors the phone's ``rememberedAs``.

    A server the user added counts as another place once it moves between this
    PC, the local network and the internet. One addressed by name can't be told
    apart, so moving it to another address doesn't ask again. Never
    :data:`THIS_PC`, whatever the provider is called.
    """
    from gaia.llm.cloud_providers import RESERVED_IDS

    network = network_of(provider)
    if network in ("this_pc", "local_network") or provider == THIS_PC:
        return f"{provider}@{network or 'unplaced'}"
    if network is None and provider not in RESERVED_IDS:
        return f"{provider}@unplaced"
    return provider


def reader_name(model: str) -> str:
    """What a yes to *model* is kept under: its provider, else the model itself."""
    from gaia.llm.hybrid import is_hybrid_model
    from gaia.llm.inference_location import known_cloud_provider

    if not is_hybrid_model(model):
        provider = known_cloud_provider(model)
        if provider:
            return provider_key(provider)
    return f"model:{model}"


def only_reader(reader: str) -> ImageGate:
    """Images go to *reader*, or a model on this PC."""
    return ImageGate(standing=lambda model: reader_name(model) == reader)


def only_this_pc() -> ImageGate:
    """Images, and the text of the file, go to a model on this PC."""
    return ImageGate(text_stays=True)


def rule_unknown() -> ImageGate:
    """:func:`only_this_pc` for a file whose rule can't be told."""
    return ImageGate(text_stays=True, rule=MAYBE)


def library_gate(kept: Optional[str], changed: bool) -> ImageGate:
    """The gate for a library file nobody is asked about now.

    *kept* is the reader stored with it, *changed* whether its bytes are no
    longer the ones it was stored with.
    """
    return own_reading_gate() if kept is None or changed else only_reader(kept)


def kept_from(
    told: Any, model: str, *, picked: bool = True
) -> Optional[List[Dict[str, Any]]]:
    """The files whose own rule keeps their images from *model*, a cloud reader the
    run itself may use; None when *told* doesn't list the whole library.

    *picked* is whether *model* is the image model chosen in Settings, which a file
    with no reader of its own may go to.

    For an agent that can't hold a file's own rule: the PC works it out for the
    one reader of the run. *told* is what :class:`LibraryFiles` takes.
    """
    told = told if isinstance(told, dict) else {}
    files = told.get("files")
    if told.get("complete") is not True or not isinstance(files, list):
        return None
    reader = reader_name(model)
    kept = []
    for file in files:
        if _path_of(file) is None:
            return None
        named = file.get("image_reader", "")
        if named is None and picked:
            continue
        sha256 = file.get("sha256")
        known = isinstance(sha256, str) and _SHA256.fullmatch(sha256)
        if named != reader or not known:
            entry = {"path": file["path"]}
            kept.append({**entry, "sha256": sha256} if known else entry)
    return kept


def gate_in_run(host: Any, path: str) -> Optional[ImageGate]:
    """The library's own rule for a picture a tool opens in a run with a gate.

    None outside one: there the person at the PC opens it.
    """
    library = getattr(host, "library_files", None)
    if not in_gated_run() or not isinstance(library, LibraryFiles):
        return None
    attached = getattr(host, "attached_documents", None) or ()
    return library.gate_for(path, first_read=path in attached)


class LibraryFiles:
    """What the PC app told the agent about the user's library, for one turn.

    ``{"complete": bool, "files": [{"path", "image_reader", "sha256"}, ...]}``.
    Anything missing or not understood means images stay on this PC.
    """

    def __init__(self, told: Any):
        told = told if isinstance(told, dict) else {}
        files = told.get("files")
        self._files = files if isinstance(files, list) else []
        named = [f for f in self._files if _path_of(f)]
        self.complete = (
            told.get("complete") is True
            and isinstance(files, list)
            and len(named) == len(files)
        )
        self._by_path: Dict[str, Any] = {f["path"]: f for f in named}
        self._by_inode: Dict[Any, Any] = {}
        #: Files looked up in vain, as they were then.
        self._unknown: Set[Any] = set()
        self._by_content = _index(named, lambda f: f.get("sha256"))

    def gate_for(self, path: str, first_read: bool = False) -> Optional[ImageGate]:
        """The gate for *path*; None when it isn't in the library.

        *first_read* is for a file the user attached to the chat: the PC always
        lists those it has read, so one it left out is new.
        """
        now = None
        try:
            entry = self._entry(path)
            if entry is None and self._by_content:
                # The same bytes at another path; the library keeps one.
                now = _content_of(path)
                entry = self._by_content.get(now)
        except OSError as exc:
            log.warning("Can't tell whether the library has %s: %s", path, exc)
            return rule_unknown()
        if entry is None:
            return None if self.complete or first_read else rule_unknown()
        if "image_reader" not in entry:
            return rule_unknown()
        kept, sha256 = entry["image_reader"], entry.get("sha256")
        if kept is None:
            return library_gate(None, False)
        if not (kept and isinstance(kept, str)):
            return rule_unknown()
        if not (isinstance(sha256, str) and _SHA256.fullmatch(sha256)):
            return rule_unknown()
        try:
            now = now or _content_of(path)
        except OSError as exc:
            log.warning("Can't tell whether %s changed: %s", path, exc)
            return rule_unknown()
        return library_gate(kept, now != sha256)

    def _entry(self, path: str) -> Optional[Dict[str, Any]]:
        for name in (os.path.abspath(path), os.path.realpath(path)):
            if name in self._by_path:
                return self._by_path[name]
        # Another spelling: a link, or other letter case where that is one file.
        stat = _stat_of(path)
        inode = _inode_of(stat)
        if stat is None or inode is None or not self._by_path:
            return None
        # A rename or a new link changes ctime, so such a file is looked up again.
        seen = (path, inode, stat.st_ctime_ns)
        if inode not in self._by_inode and seen not in self._unknown:
            # A save that replaces a file gives it another inode.
            self._by_inode = _index(
                self._by_path.values(), lambda f: _inode_of(_stat_of(f["path"]))
            )
            if inode not in self._by_inode:
                self._unknown.add(seen)
        return self._by_inode.get(inode)


def _index(files: Iterable[Any], key: Callable[[Any], Any]) -> Dict[Any, Any]:
    """*files* by *key*. Two that name different readers become a path alone."""
    index: Dict[Any, Any] = {}
    for file in files:
        at = key(file)
        if not isinstance(at, (str, tuple)):
            continue
        known = index.setdefault(at, file)
        if known.get("image_reader", "") != file.get("image_reader", ""):
            index[at] = {"path": file["path"]}
    return index


def _path_of(entry: Any) -> Optional[str]:
    path = entry.get("path") if isinstance(entry, dict) else None
    return path if path and isinstance(path, str) else None


def _stat_of(path: str) -> Optional[os.stat_result]:
    try:
        return os.stat(path)
    except (OSError, ValueError):
        return None


def _inode_of(stat: Optional[os.stat_result]) -> Optional[Tuple[int, int]]:
    return (stat.st_dev, stat.st_ino) if stat and stat.st_ino else None


def _content_of(path: str) -> str:
    """The SHA-256 of *path*, read again only once its size or times change.

    Read every time on Windows, where they may not.
    """
    if not _TIMES_SHOW_EDITS:
        return _sha256_of(path)
    key = os.path.abspath(path)
    look = _look_of(path)
    with _known_lock:
        known = _known_content.get(key)
        if known is not None and known[0] == look:
            _known_content.move_to_end(key)
            return known[1]
    digest = _sha256_of(path)
    settled = time.time_ns() - max(look[-2:]) > _SETTLED_NS
    if settled and _look_of(path) == look:
        with _known_lock:
            _known_content[key] = (look, digest)
            _known_content.move_to_end(key)
            while len(_known_content) > _KNOWN_FILES:
                _known_content.popitem(last=False)
    return digest


def _look_of(path: str) -> Tuple[int, ...]:
    now = os.stat(path)
    return (now.st_dev, now.st_ino, now.st_size, now.st_mtime_ns, now.st_ctime_ns)


def _sha256_of(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as file:
        while chunk := file.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()
