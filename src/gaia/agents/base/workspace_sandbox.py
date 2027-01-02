# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The OS fence a shell command runs in under workspace access.

Workspace access runs a command without asking only when the operating system
holds it to the workspace folders, so no program it starts can write past them.
Today that is bubblewrap (``bwrap``) on Linux. Inside the fence:

- only the workspace folders, the agent's scratch folder and a private
  ``/tmp`` can be written;
- nothing that runs code on its own can be changed, by the rules a file edit
  is held to (:func:`gaia.agents.base.console.edit_is_inside`): every hidden
  file and folder in the workspace (``.envrc``, ``.vscode``, ``.husky``,
  ``.github``), a folder on ``PATH``, a project's ``mcp_servers.json``, and in
  a git folder what git runs or reads programs from (``hooks``, ``config``, a
  worktree's ``commondir``).
  Those are mounted read-only; what a command creates at such a path is set
  aside once it exits (:class:`WorkspaceGuard`). Exceptions, searched by
  neither rule: ``node_modules``, folders marked as caches (``CACHEDIR.TAG``)
  and the hidden folders tools regenerate (:data:`REGENERATED`), which hold
  code only the person starts, like ``dist``;
- files can be read, except GAIA's own state, credential files and folders,
  the secrets GAIA hands its child processes, and the sockets that would let
  a command start a program outside the fence (the session and system bus,
  Docker, LXD, Incus, libvirt): ``/run`` is emptied;
- opening a workspace ``.env`` file fails (:func:`_env_files`), unless its bytes
  are the ones in the repository's HEAD (:func:`_still_closed`); the templates
  ``.env.example`` and ``.env.sample`` open as usual;
- there is no network, only the command's own loopback;
- the command sees only its own processes.

So a fenced command can read most files but can send nothing anywhere, and
can change only files nothing runs unless the person does. macOS and Windows
have no fence GAIA has proven yet, so there a command asks as in Ask, and
:func:`unavailable_reason` says why.
"""

from __future__ import annotations

import errno
import hashlib
import os
import re
import selectors
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
from typing import (
    Callable,
    Container,
    Dict,
    Iterator,
    List,
    NamedTuple,
    Optional,
    Sequence,
    Set,
    Tuple,
)

from gaia.agents.base.write_safety import (
    PROJECT_MCP_FILE,
    is_too_broad_folder,
    path_folders,
)
from gaia.logger import get_logger

logger = get_logger(__name__)

BWRAP = "bwrap"

#: A failed probe is re-run after this long, so installing bubblewrap needs no restart.
_RETRY_FAILED_PROBE_SECONDS = 60.0
_PROBE_TIMEOUT_SECONDS = 10.0

#: Files in the home folder that hold a password or token, or say where one is.
_HOME_SECRET_FILES = (
    (".netrc",),
    (".git-credentials",),
    (".Xauthority",),
    (".pypirc",),
    (".npmrc",),
    (".yarnrc.yml",),
    (".pgpass",),
    (".my.cnf",),
    (".s3cfg",),
    (".boto",),
    (".vault-token",),
    (".cargo", "credentials"),
    (".cargo", "credentials.toml"),
    (".gem", "credentials"),
    (".m2", "settings.xml"),
    (".gradle", "gradle.properties"),
    (".huggingface", "token"),
    (".cache", "huggingface", "token"),
)
#: Home folders of sign-in tokens, keys and browser sessions that are not in
#: ``SECRET_DIRECTORIES`` (which already holds ``.ssh``, ``.gnupg``, ``.aws``,
#: ``.azure``, ``.kube``, ``.docker`` and gcloud's).
_HOME_SECRET_FOLDERS = (
    (".config", "gh"),
    (".config", "glab-cli"),
    (".config", "hub"),
    (".config", "op"),
    (".config", "doctl"),
    (".config", "hcloud"),
    (".config", "rclone"),
    (".oci",),
    (".terraform.d",),
    (".password-store",),
    (".local", "share", "keyrings"),
    (".mozilla",),
    (".thunderbird",),
    (".config", "google-chrome"),
    (".config", "chromium"),
    (".config", "BraveSoftware"),
    (".config", "microsoft-edge"),
)
#: Sockets that start a program outside the fence when connected to.
_CONTROL_SOCKETS = ("/run/docker.sock", "/run/podman", "/run/user/{uid}")
#: Privileged local services that can act outside the fence for whoever
#: connects. Those under ``/run`` go with it (:data:`_RUN_FOLDERS`); these stay
#: hidden by name too, so a PC where ``/var/run`` is its own folder is covered.
_PRIVILEGED_SOCKETS = (
    "/var/snap/lxd/common/lxd/unix.socket",
    "/var/snap/lxd/common/lxd-user/unix.socket",
    "/var/lib/lxd/unix.socket",
    "/var/lib/incus/unix.socket",
    "/var/lib/incus/unix.socket.user",
    "/run/incus",
    "/run/libvirt",
    "/var/run/libvirt",
    "/run/dbus",
    "/var/run/dbus",
)
#: Emptied in the fence: they hold the sockets of the PC's services.
_RUN_FOLDERS = ("/run", "/var/run")
#: What in ``/run`` programs need to start, and holds no socket: NixOS keeps
#: its programs and their wrappers here; removable drives mount under ``media``.
_RUN_KEPT = (
    "/run/current-system",
    "/run/booted-system",
    "/run/wrappers",
    "/run/opengl-driver",
    "/run/opengl-driver-32",
    "/run/media",
)
#: Environment variables that point a program at one of those, or at the screen.
_UNSET_IN_FENCE = (
    "DBUS_SESSION_BUS_ADDRESS",
    "SSH_AUTH_SOCK",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "DOCKER_HOST",
    "DBUS_SYSTEM_BUS_ADDRESS",
)

#: Hidden folders and files tools regenerate, which hold caches or build output
#: nothing runs unless the person starts that tool, like ``node_modules`` or
#: ``dist``: a fenced command may change them. A virtual environment is not one
#: of them: an editor or shell can activate it on its own.
REGENERATED = frozenset(
    {
        ".pytest_cache",
        ".mypy_cache",
        ".ruff_cache",
        ".hypothesis",
        ".coverage",
        ".eslintcache",
        ".nyc_output",
        ".parcel-cache",
        ".turbo",
        ".next",
        ".nuxt",
        ".svelte-kit",
        ".angular",
        ".docusaurus",
        ".astro",
        ".vite",
        ".ipynb_checkpoints",
        ".sass-cache",
        ".jekyll-cache",
        ".gradle",
        ".dart_tool",
        ".last-run.json",
    }
)
#: Installed packages: code the person runs on purpose, changed by installs and
#: builds wholesale, so not searched for hidden files.
_NOT_SEARCHED = frozenset({"node_modules"})
#: A folder holding this file marks itself as a cache (https://bford.info/cachedir/).
_CACHE_TAG = "CACHEDIR.TAG"
#: In a git folder, what git runs or reads the programs it runs from.
_GIT_RUNS = ("hooks", "config", "config.worktree", "commondir", "gitdir")
#: The workspace folders are searched before each fenced run; past this many
#: entries the run is not started, rather than started unguarded. The search
#: after the run has no limit: stopping it early would miss what the run made.
MAX_SEARCHED = 500_000
#: The same for the search for ``.env`` files, which skips no folder.
MAX_ENV_SEARCHED = 2_000_000
#: ``.env`` names that are templates, so they open as usual.
_ENV_TEMPLATES = frozenset({".env.example", ".env.sample"})
#: ``.env`` files one result names; the rest are counted.
_MAX_NAMED = 5
#: What bubblewrap accepts on its command line, and room for the program's own.
_MAX_ARGS = 9000
_PROGRAM_ARGS = 10
#: A larger ``.env`` file stays closed without being compared with git's copy.
_MAX_ENV_BYTES = 1_000_000
#: How long comparing with git may take for one repository, and for all of them.
_GIT_SECONDS = 2.0
_ALL_GIT_SECONDS = 3.0
#: How much of git's output is read for one repository.
_MAX_GIT_OUTPUT = 1_000_000
#: Prints a program's own capabilities, as the kernel lists them.
_SHOW_CAPABILITIES = (
    "while read -r key value; do "
    'if [ "$key" = CapEff: ]; then echo "$value"; fi; '
    "done < /proc/self/status"
)
#: What a program prints when the system refuses it a file.
_REFUSED = re.compile(r"Permission denied|Operation not permitted", re.I)
_GIT_COMMAND = re.compile(r"(?:^|[\s;&|(/])git(?=\s)")

#: Why commands can't be fenced, as :func:`unavailable_code` names it.
UNSUPPORTED_OS = "unsupported_os"
NOT_INSTALLED = "not_installed"
BLOCKED = "blocked"

_probe_lock = threading.Lock()
_probe: Optional[Tuple[Optional[Tuple[str, str]], float]] = None
#: The :func:`_shut_file` a fenced program was seen failing to open.
_proven_shut: Optional[str] = None


class FenceUnavailable(RuntimeError):
    """A fenced run was asked for on a PC that cannot fence one."""


def unavailable_reason() -> Optional[str]:
    """Why no command can be fenced on this PC, or None when one can.

    A sentence for the person: it names what is missing and how to get it.
    """
    found = _unavailable()
    return found[1] if found else None


def unavailable_code() -> Optional[str]:
    """:data:`UNSUPPORTED_OS`, :data:`NOT_INSTALLED` or :data:`BLOCKED`; None
    when commands can be fenced. For a front-end that words it itself."""
    found = _unavailable()
    return found[0] if found else None


def _unavailable() -> Optional[Tuple[str, str]]:
    """A working fence is remembered for the life of the process."""
    global _probe  # pylint: disable=global-statement
    with _probe_lock:
        if _probe is not None:
            found, checked = _probe
            fresh = time.monotonic() - checked < _RETRY_FAILED_PROBE_SECONDS
            if found is None or fresh:
                return found
        found = _probe_reason()
        _probe = (found, time.monotonic())
    if found is not None:
        logger.info("Workspace sandbox unavailable: %s", found[1])
    return found


def _probe_reason() -> Optional[Tuple[str, str]]:
    if not sys.platform.startswith("linux"):
        system = "macOS" if sys.platform == "darwin" else "Windows"
        return (
            UNSUPPORTED_OS,
            f"Commands ask as in Ask: GAIA has no sandbox for them on {system} yet.",
        )
    exe = shutil.which(BWRAP)
    if exe is None:
        return (
            NOT_INSTALLED,
            "Commands ask as in Ask: bubblewrap is not installed. Install it "
            "(for example `sudo apt install bubblewrap`) to run them in the "
            "workspace sandbox without asking.",
        )
    try:
        done = subprocess.run(
            [
                exe,
                *_namespace_args(),
                *("--ro-bind", "/", "/", "--proc", "/proc"),
                *("--", "/bin/sh", "-c", _SHOW_CAPABILITIES),
            ],
            capture_output=True,
            text=True,
            timeout=_PROBE_TIMEOUT_SECONDS,
            check=False,
            stdin=subprocess.DEVNULL,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return (
            BLOCKED,
            f"Commands ask as in Ask: bubblewrap could not be started ({exc}).",
        )
    if done.returncode != 0:
        detail = (done.stderr or "").strip().splitlines()
        return (
            BLOCKED,
            "Commands ask as in Ask: bubblewrap can't create a sandbox on this "
            f"PC ({detail[0] if detail else f'exit code {done.returncode}'}). "
            "Unprivileged user namespaces may be turned off.",
        )
    capabilities = (done.stdout or "").strip()
    if not capabilities or capabilities.strip("0"):
        return (
            BLOCKED,
            "Commands ask as in Ask: GAIA could not confirm that a command in the "
            "sandbox runs without administrator rights on this PC.",
        )
    return None


def _namespace_args() -> List[str]:
    # Probed with the run's namespaces, so a PC that can't give a command its
    # own network can't fence one either. Without --cap-drop, a command started
    # by root keeps root's capabilities.
    return [
        "--die-with-parent",
        "--unshare-pid",
        "--unshare-ipc",
        "--unshare-net",
        "--cap-drop",
        "ALL",
    ]


def _real(path: str) -> str:
    return os.path.realpath(os.path.expanduser(path))


def _inside(path: str, folder: str) -> bool:
    try:
        return os.path.commonpath([path, folder]) == folder
    except ValueError:
        return False


def hidden_paths() -> List[str]:
    """What no fenced command may read, link-resolved, existing ones only.

    GAIA's home holds the Agent UI's token and the permission settings; a
    ``*_TOKEN_FILE`` variable names a token GAIA handed its children.
    """
    # Deferred: both import the agents package, which imports this module.
    from gaia.home import gaia_home
    from gaia.security import SECRET_DIRECTORIES

    home = os.path.expanduser("~")
    candidates = {str(gaia_home().absolute()), *SECRET_DIRECTORIES}
    candidates.update(os.path.join(home, *parts) for parts in _HOME_SECRET_FILES)
    candidates.update(os.path.join(home, *parts) for parts in _HOME_SECRET_FOLDERS)
    uid = os.getuid() if hasattr(os, "getuid") else 0
    candidates.update(path.format(uid=uid) for path in _CONTROL_SOCKETS)
    candidates.update(_PRIVILEGED_SOCKETS)
    for name in ("XDG_RUNTIME_DIR", "XAUTHORITY"):
        if os.environ.get(name, "").strip():
            candidates.add(os.environ[name])
    for name, value in os.environ.items():
        if name.upper().endswith("_TOKEN_FILE") and value.strip():
            candidates.add(value)
    return sorted({_real(path) for path in candidates if os.path.lexists(path)})


def usable_roots(roots: Sequence[str]) -> Tuple[str, ...]:
    """The workspace folders a fence can open for writing, link-resolved.

    Never a home folder or a drive root, never one inside a hidden path, and
    never a folder on ``PATH``: every file written there would run in place of
    a program, so it can't be opened and still keep that out.
    """
    hidden = hidden_paths()
    on_path = path_folders()
    usable = []
    for root in roots:
        if not root or is_too_broad_folder(root):
            continue
        real = _real(root)
        if not os.path.isdir(real) or any(_inside(real, h) for h in hidden):
            continue
        if os.path.normcase(real) in on_path:
            continue
        if real not in usable:
            usable.append(real)
    return tuple(usable)


def fenced_folder(cwd: str, roots: Sequence[str]) -> Optional[str]:
    """The workspace folder holding *cwd*, or None when it is outside every one."""
    real = _real(cwd)
    for root in usable_roots(roots):
        if _inside(real, root):
            return root
    return None


class _Mark(NamedTuple):
    """A code-running path as it was before a fenced run."""

    ident: Tuple[int, int]
    """``(st_dev, st_ino)``, which a rename keeps and a new file never shares."""
    link: Optional[str]
    """Its target when it is a symbolic link."""


class _Found(NamedTuple):
    paths: List[str]
    """Hidden entries, git's own files (and strays among them) and ``PATH``
    folders, existing or not."""
    gitdirs: List[str]
    """Git folders: a repository's ``.git``, a bare one, a submodule's, a worktree's."""
    caches: Set[str]
    """Folders tagged as caches, which were not searched."""
    unreadable: List[str]
    """Folders that could not be listed or entered, so were not searched."""


def _missing(path: str) -> bool:
    """True when nothing is at *path*; False when something is, or it can't be told."""
    try:
        os.lstat(path)
    except (FileNotFoundError, NotADirectoryError):
        return True
    except OSError:
        return False
    return False


def _identity(path: str) -> Optional[_Mark]:
    try:
        st = os.lstat(path)
    except OSError:
        return None
    link = None
    if stat.S_ISLNK(st.st_mode):
        try:
            link = os.readlink(path)
        except OSError:
            link = ""
    return _Mark((st.st_dev, st.st_ino), link)


def _is_gitdir(names: Set[str]) -> bool:
    """A git folder, told by what it holds: a repository's (or a bare one), a
    submodule's under ``.git/modules``, or a linked worktree's."""
    return "HEAD" in names and ({"objects", "refs"} <= names or "commondir" in names)


def _git_folders_in(gitdir: str, strays: List[str]) -> Iterator[str]:
    """*gitdir* and the git folders git keeps inside it: each submodule's (any
    depth under ``modules``) and each linked worktree's.

    Anything else under ``modules`` or ``worktrees`` goes to *strays*: git
    could take it up as a submodule's folder, hooks and all, the next time one
    of that name is added, so a fenced command may not leave one there.
    """
    yield gitdir
    for sub in ("modules", "worktrees"):
        yield from _git_folders_under(os.path.join(gitdir, sub), strays)


def _git_folders_under(folder: str, strays: List[str]) -> Iterator[str]:
    try:
        with os.scandir(folder) as it:
            entries = list(it)
    except OSError:
        return
    for entry in entries:
        if not entry.is_dir(follow_symlinks=False):
            strays.append(entry.path)
            continue
        try:
            names = set(os.listdir(entry.path))
        except OSError:
            strays.append(entry.path)
            continue
        if _is_gitdir(names):
            yield from _git_folders_in(entry.path, strays)
            continue
        # A submodule named a/b sits a level deeper; a folder that leads to
        # no git folder at all is a stray.
        before = len(strays)
        found = list(_git_folders_under(entry.path, strays))
        if found:
            yield from found
        else:
            del strays[before:]
            strays.append(entry.path)


def _outermost_shut(folder: str, root: str, needs: int = os.R_OK | os.X_OK) -> str:
    """The folder to name for *folder* that can't be searched: the outermost one
    from *root* down that its owner can't list or enter (*needs*), since nothing
    below a folder that can't be entered can be found, or mounted, on its own."""
    path = root
    parts = os.path.relpath(folder, root).split(os.sep)
    for part in [""] + [p for p in parts if p not in ("", ".")]:
        path = os.path.join(path, part) if part else path
        if not os.access(path, needs):
            return path
    return folder


def _search(
    roots: Sequence[str], caches: Optional[Set[str]] = None, capped: bool = True
) -> _Found:
    """Every path in *roots* a fenced command must not change, existing or not.

    The rules a file edit is held to (:func:`gaia.agents.base.console.edit_is_inside`):
    each hidden file or folder (searched no deeper: the whole of it counts), in
    each git folder what git runs or reads programs from, each
    ``mcp_servers.json``, and each ``PATH`` folder inside the workspace. Not
    searched: ``node_modules``, the hidden folders in :data:`REGENERATED`, and folders
    tagged as caches; after a run, *caches* are the ones found before it, so a
    tag the command wrote hides nothing. A folder that can't be listed or
    entered is named in ``unreadable``.

    Raises:
        FenceUnavailable: *capped* and more than :data:`MAX_SEARCHED` entries
            to search.
    """
    found: List[str] = []
    gitdirs: List[str] = []
    tagged: Set[str] = set()
    unreadable: List[str] = []
    searched = 0
    for root in roots:
        stack = [root]
        while stack:
            folder = stack.pop()
            try:
                with os.scandir(folder) as it:
                    entries = list(it)
            except (FileNotFoundError, NotADirectoryError):
                continue
            except OSError:
                unreadable.append(_outermost_shut(folder, root))
                continue
            if not os.access(folder, os.X_OK):
                unreadable.append(_outermost_shut(folder, root))
                continue
            searched += len(entries)
            if capped and searched > MAX_SEARCHED:
                raise FenceUnavailable(
                    f"the workspace folders hold more than {MAX_SEARCHED:,} files, "
                    "too many to check before and after a sandboxed command for "
                    "files that run code on their own."
                )
            names = {e.name for e in entries}
            if folder != root:
                is_cache = (
                    folder in caches if caches is not None else _CACHE_TAG in names
                )
                if is_cache:
                    tagged.add(folder)
                    continue
            if _is_gitdir(names):
                gitdirs.extend(_git_folders_in(folder, found))
                continue
            for entry in entries:
                name = entry.name
                if name.startswith("."):
                    if name in REGENERATED or name.startswith(".coverage."):
                        continue
                    if name == ".git" and entry.is_dir(follow_symlinks=False):
                        gitdirs.extend(_git_folders_in(entry.path, found))
                    else:
                        found.append(entry.path)
                elif name.lower() == PROJECT_MCP_FILE:
                    found.append(entry.path)
                elif name not in _NOT_SEARCHED and entry.is_dir(follow_symlinks=False):
                    stack.append(entry.path)
    for gitdir in gitdirs:
        found.extend(os.path.join(gitdir, name) for name in _GIT_RUNS)
    for folder in path_folders():
        if any(_inside(folder, root) for root in roots):
            found.append(folder)
    return _Found(
        found,
        gitdirs,
        caches if caches is not None else tagged,
        list(dict.fromkeys(unreadable)),
    )


class KeptOut(NamedTuple):
    """A file a fenced command can't open."""

    path: str
    shown: str
    """How a result names it: its path, and for a link or a second name of the
    same file, what it stands for."""
    link: str = ""
    """The link that led to it, if one did."""
    ident: Optional[Tuple[int, int]] = None
    """``(st_dev, st_ino)``, the same for each name of one file."""
    judged: bool = True
    """False for a further name of a file found, which follows that file."""

    def mentioned_in(self, output: str) -> bool:
        return any(
            re.search(_word(path) + r"(?!\.?[\w-])", output)
            for path in (self.path, self.link)
            if path
        )


def _word(path: str) -> str:
    """A pattern for the name of *path* that starts where a name can start:
    ``.env`` is not in ``process.env``."""
    return r"(?<![\w.-])" + re.escape(os.path.basename(path))


def _listed(names: Sequence[str]) -> str:
    more = len(names) - _MAX_NAMED
    listed = ", ".join(names[:_MAX_NAMED])
    return f"{listed} and {more} more" if more > 0 else listed


def _is_env_name(name: str) -> bool:
    low = name.lower()
    return (low == ".env" or low.startswith(".env.")) and low not in _ENV_TEMPLATES


def _every_folder(
    roots: Sequence[str], shut: List[str]
) -> Iterator[List[Tuple["os.DirEntry[str]", bool]]]:
    """The entries of each folder in *roots*, each with whether it is a link;
    none is skipped and links are not followed. A folder that can't be listed or
    entered goes to *shut*.

    Raises:
        FenceUnavailable: more than :data:`MAX_ENV_SEARCHED` entries.
    """
    searched = 0
    for root in _outermost(roots):
        stack = [root]
        while stack:
            folder = stack.pop()
            try:
                with os.scandir(folder) as it:
                    entries = [(entry, entry.is_symlink()) for entry in it]
                inner = [
                    entry.path
                    for entry, _ in entries
                    if entry.is_dir(follow_symlinks=False)
                ]
            except (FileNotFoundError, NotADirectoryError):
                continue
            except OSError:
                shut.append(_outermost_shut(folder, root))
                continue
            if not os.access(folder, os.X_OK):
                shut.append(_outermost_shut(folder, root))
                continue
            searched += len(entries)
            if searched > MAX_ENV_SEARCHED:
                raise FenceUnavailable(
                    f"the workspace folders hold more than {MAX_ENV_SEARCHED:,} "
                    "files, too many to check for .env files before a sandboxed "
                    "command."
                )
            yield entries
            stack.extend(inner)


def _env_files(guard: WorkspaceGuard) -> Tuple[Dict[str, KeptOut], List[str]]:
    """The ``.env`` files in the workspace folders of *guard*, by link-resolved
    path, and the folders that couldn't be searched: one that can't be listed or
    entered, and one holding such a file that can't be looked at.

    Every folder is searched, installed packages and caches included. A link
    counts by the name of the file it leads to, inside the workspace or not. One
    with a ``.env`` name where :meth:`WorkspaceGuard.checks` counts whatever file
    it leads to. So does each other name (hard link) in the workspace of a file
    found. A folder named ``.env`` is not a file.
    """
    roots = guard.roots
    found: Dict[str, KeptOut] = {}
    shut: List[str] = []
    shared: Dict[Tuple[int, int], str] = {}

    def unseen(path: str) -> None:
        """Close the folder of *path*, which can't be looked at. Nothing outside
        the workspace is closed for that."""
        root = next((r for r in roots if _inside(path, r)), None)
        if root is not None:
            shut.append(_outermost_shut(os.path.dirname(path), root, os.X_OK))

    def follow(link: str) -> None:
        try:
            real = _real(link)
        except OSError as exc:
            unseen(os.fsdecode(exc.filename or link))
            return
        name = os.path.basename(real)
        if _is_env_name(name) or (
            name.lower() not in _ENV_TEMPLATES
            and _is_env_name(os.path.basename(link))
            and guard.checks(link)
        ):
            keep(real, f"{link} (a link to {real})", link)

    def keep(path: str, shown: str, link: str = "") -> None:
        try:
            st = os.lstat(path)
        except (FileNotFoundError, NotADirectoryError):
            return
        except OSError as exc:
            # No program can follow a link that loops or holds such a long name.
            too_long = any(len(os.fsencode(name)) > 255 for name in path.split(os.sep))
            if not (link and (exc.errno == errno.ELOOP or too_long)):
                unseen(path)
            return
        # Never a device: a link to /dev/null must leave /dev/null alone.
        if not (stat.S_ISREG(st.st_mode) or stat.S_ISFIFO(st.st_mode)):
            return
        ident = (st.st_dev, st.st_ino)
        if path not in found or not link:
            found[path] = KeptOut(path, shown, link, ident)
        if st.st_nlink > 1:
            shared.setdefault(ident, path)

    for entries in _every_folder(roots, shut):
        for entry, is_link in entries:
            if is_link:
                follow(entry.path)
            elif _is_env_name(entry.name):
                keep(entry.path, entry.path)
    if shared:
        inodes = {inode for _, inode in shared}
        for entries in _every_folder(roots, shut):
            for entry, _ in entries:
                if entry.inode() not in inodes or entry.path in found:
                    continue
                mark = _identity(entry.path)
                if mark is None:
                    if not _missing(entry.path):
                        shut.append(os.path.dirname(entry.path))
                    continue
                first = shared.get(mark.ident)
                if first is not None:
                    found[entry.path] = KeptOut(
                        entry.path,
                        f"{entry.path} (the same file as {first})",
                        ident=mark.ident,
                        judged=False,
                    )
    return found, list(dict.fromkeys(shut))


class _Stamp(NamedTuple):
    """What tells that a file is the one that was hashed."""

    dev: int
    ino: int
    size: int
    mtime: int
    ctime: int


def _stamp(st: os.stat_result) -> _Stamp:
    return _Stamp(st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)


def _still_closed(
    found: Dict[str, KeptOut],
    roots: Sequence[str],
    fence_for: Callable[[str], List[str]],
) -> Tuple[Dict[str, KeptOut], Dict[str, _Stamp]]:
    """*found* without the files whose exact bytes are in HEAD of their
    repository, and those files, each as it was when it was hashed.

    *fence_for* gives the argv that runs a program in a folder inside the fence,
    with every file in *found* kept out. Git runs there, once for each
    repository, and only names the blob in HEAD: the bytes on disk are hashed
    here. Any doubt leaves a file closed, and one closed name of a file closes
    all its names. Repositories nearest the top of *roots* come first, and the
    first one to run out of time ends the search.
    """
    repos: Dict[str, List[str]] = {}
    for kept in found.values():
        top = _repository_of(kept.path) if kept.judged else None
        if top is not None:
            repos.setdefault(top, []).append(kept.path)
    unchanged: Dict[str, _Stamp] = {}
    last = time.monotonic() + _ALL_GIT_SECONDS
    try:
        for top in sorted(repos, key=lambda top: (_depth(top, roots), top)):
            deadline = min(last, time.monotonic() + _GIT_SECONDS)
            blobs = _head_blobs(fence_for(top), top, repos[top], deadline)
            for path, blob in blobs.items():
                stamp = _hashes_to(found[path], blob)
                if time.monotonic() > deadline:
                    raise subprocess.TimeoutExpired("git", _GIT_SECONDS)
                if stamp is not None:
                    unchanged[path] = stamp
    except subprocess.TimeoutExpired:
        logger.debug("Comparing .env files with git ran out of time")
    shut = {k.ident for k in found.values() if k.judged and k.path not in unchanged}
    stamps = {(stamp.dev, stamp.ino): stamp for stamp in unchanged.values()}
    closed = {path: kept for path, kept in found.items() if kept.ident in shut}
    left_open = {
        path: stamps[kept.ident] for path, kept in found.items() if path not in closed
    }
    return closed, left_open


def _check_unchanged(left_open: Dict[str, _Stamp]) -> None:
    """Raise FenceUnavailable when a file left open isn't the one hashed."""
    for path, stamp in left_open.items():
        try:
            same = _stamp(os.lstat(path)) == stamp
        except OSError:
            same = False
        if not same:
            raise FenceUnavailable(
                f"{path} changed while GAIA was checking it. Run the command again."
            )


def _depth(top: str, roots: Sequence[str]) -> int:
    """How many folders below the nearest of *roots* the folder *top* is; one
    that is elsewhere comes after them all."""
    depths = [top.count(os.sep) - r.count(os.sep) for r in roots if _inside(top, r)]
    if any(_inside(root, top) for root in roots):
        depths.append(0)
    return min(depths, default=sys.maxsize)


def _repository_of(path: str) -> Optional[str]:
    """The nearest folder above *path* that holds a ``.git``."""
    folder = os.path.dirname(path)
    while not os.path.lexists(os.path.join(folder, ".git")):
        parent = os.path.dirname(folder)
        if parent == folder:
            return None
        folder = parent
    return folder


def _head_blobs(
    fence: Sequence[str], top: str, paths: Sequence[str], deadline: float
) -> Dict[str, str]:
    """The blob id HEAD of the repository at *top* holds for each of *paths*.

    Empty when git can't say. *fence* goes before git on its command line.

    Raises:
        subprocess.TimeoutExpired: git was still running at *deadline*.
    """
    names = {os.fsencode(os.path.relpath(path, top)): path for path in paths}
    argv = [
        *fence,
        *("git", "--no-pager", "-c", "core.fsmonitor=false"),
        *("-c", f"core.hooksPath={os.devnull}"),
        *("ls-tree", "-z", "HEAD", "--"),
        *(os.fsdecode(name) for name in names),
    ]
    if len(argv) > _MAX_ARGS:
        return {}
    # None of the caller's own GIT_ variables, and nothing that starts a program.
    env = {key: os.environ[key] for key in ("PATH", "HOME") if key in os.environ}
    env.update(
        LC_ALL="C",
        GIT_ALLOW_PROTOCOL="none",
        GIT_CEILING_DIRECTORIES=os.path.dirname(top),
        GIT_CONFIG_GLOBAL=os.devnull,
        GIT_CONFIG_NOSYSTEM="1",
        GIT_LITERAL_PATHSPECS="1",
        GIT_NO_LAZY_FETCH="1",
        GIT_NO_REPLACE_OBJECTS="1",
        GIT_OPTIONAL_LOCKS="0",
        GIT_TERMINAL_PROMPT="0",
    )
    try:
        printed = _output_of(argv, top, env, deadline)
    except OSError as exc:
        logger.debug("git could not read HEAD of %s: %s", top, exc)
        return {}
    blobs: Dict[str, str] = {}
    for entry in printed.split(b"\0"):
        match = re.fullmatch(
            rb"100(?:644|755) blob ([0-9a-f]{40}|[0-9a-f]{64})\t(.+)", entry, re.S
        )
        if match and match[2] in names:
            path = names[match[2]]
            # A name listed twice matches nothing.
            blobs[path] = "" if path in blobs else match[1].decode("ascii")
    return blobs


def _output_of(
    argv: Sequence[str], cwd: str, env: Dict[str, str], deadline: float
) -> bytes:
    """What *argv* prints; nothing when it fails or prints more than
    :data:`_MAX_GIT_OUTPUT`, and no more than that is read.

    Raises:
        OSError: it can't be started.
        subprocess.TimeoutExpired: it was still running at *deadline*.
    """
    printed = bytearray()
    with (
        subprocess.Popen(
            argv,
            cwd=cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        ) as proc,
        selectors.DefaultSelector() as ready,
    ):
        try:
            ready.register(proc.stdout, selectors.EVENT_READ)
            while True:
                left = deadline - time.monotonic()
                if left <= 0 or not ready.select(left):
                    raise subprocess.TimeoutExpired(argv[0], left)
                chunk = os.read(proc.stdout.fileno(), 65536)
                if not chunk:
                    break
                printed += chunk
                if len(printed) > _MAX_GIT_OUTPUT:
                    return b""
            code = proc.wait(timeout=max(0.0, deadline - time.monotonic()))
        finally:
            if proc.poll() is None:
                proc.kill()
    return bytes(printed) if code == 0 else b""


def _hashes_to(kept: KeptOut, blob: str) -> Optional[_Stamp]:
    """The file's stamp when its raw bytes are git's *blob*, by its SHA-1 or
    SHA-256 id; None when they aren't, or can't be read."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        fd = os.open(kept.path, flags | getattr(os, "O_CLOEXEC", 0))
        with os.fdopen(fd, "rb") as file:
            st = os.fstat(fd)
            if not stat.S_ISREG(st.st_mode) or (st.st_dev, st.st_ino) != kept.ident:
                return None
            data = file.read(_MAX_ENV_BYTES + 1)
    except OSError:
        return None
    if len(data) > _MAX_ENV_BYTES:
        return None
    name = "sha256" if len(blob) == 64 else "sha1"
    digest = hashlib.new(name, b"blob %d\0" % len(data), usedforsecurity=False)
    digest.update(data)
    return _stamp(st) if digest.hexdigest() == blob else None


def _is_shut(path: str) -> bool:
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return False
    return stat.S_ISREG(st.st_mode) and stat.S_IMODE(st.st_mode) == 0


def _prove_shut(path: str) -> None:
    """Raise FenceUnavailable unless a fenced program fails to open *path*."""
    done = subprocess.run(
        [
            shutil.which(BWRAP) or BWRAP,
            *_namespace_args(),
            *("--ro-bind", "/", "/", "--", "/bin/sh", "-c"),
            'test -e "$1" && ! (: < "$1") 2>/dev/null && echo shut',
            "sh",
            path,
        ],
        capture_output=True,
        text=True,
        timeout=_PROBE_TIMEOUT_SECONDS,
        check=False,
        stdin=subprocess.DEVNULL,
    )
    if done.stdout.strip() != "shut":
        raise FenceUnavailable(
            "GAIA could not confirm that the sandbox keeps .env files out on this PC."
        )


def _shut_file() -> str:
    """A file with no permissions, mounted over each file kept out.

    It lives in GAIA's home, which no fenced command can reach.

    Raises:
        FenceUnavailable: it can't be made, or a fenced program can open it.
    """
    from gaia.home import gaia_home  # deferred: gaia.home imports the agents

    global _proven_shut  # pylint: disable=global-statement
    folder = os.path.join(_real(str(gaia_home())), "workspace-sandbox")
    path = os.path.join(folder, "kept-out")
    try:
        if not _is_shut(path):
            _proven_shut = None
            os.makedirs(folder, exist_ok=True)
            fd, made = tempfile.mkstemp(dir=folder)
            with os.fdopen(fd, "w", encoding="utf-8") as out:
                out.write("GAIA keeps this file out of the workspace sandbox.\n")
            os.chmod(made, 0)
            os.replace(made, path)
            if not _is_shut(path):
                raise FenceUnavailable(
                    "GAIA can't keep .env files out of the sandbox: the drive "
                    f"holding {folder} doesn't keep file permissions."
                )
        if _proven_shut != path:
            _prove_shut(path)
            _proven_shut = path
    except (OSError, subprocess.SubprocessError) as exc:
        raise FenceUnavailable(
            f"GAIA can't keep .env files out of the sandbox ({exc})."
        ) from exc
    return path


def _outermost(paths: Sequence[str]) -> List[str]:
    """*paths* without those inside another of them."""
    kept: Dict[str, None] = {}
    for path in sorted(set(paths), key=len):
        if not _under(path, kept):
            kept[path] = None
    return list(kept)


def _under(path: str, folders: Container[str]) -> bool:
    """Whether *path* is one of *folders* or inside one."""
    while path not in folders:
        parent = os.path.dirname(path)
        if parent == path:
            return False
        path = parent
    return True


class WorkspaceGuard:
    """Keeps a fenced command from leaving changed what runs code on its own.

    Built just before the run, it finds those paths in the workspace folders
    (:func:`_search`); :func:`command_argv` mounts the existing ones read-only,
    so the command can't write, delete or rename them. :meth:`settle`, called
    once the command has exited, searches again: whatever is now at such a
    path that wasn't there before (created, or swapped in after the command
    renamed the folder holding the original) is set aside, moved out of the
    workspace into GAIA's home, and an original the command moved is put back.
    Nothing is deleted, so a file another program wrote there while the
    command ran can still be found.
    """

    def __init__(self, roots: Sequence[str]):
        """Find what to guard in *roots*, the link-resolved workspace folders.

        Raises:
            FenceUnavailable: too many files to search (:data:`MAX_SEARCHED`), or
                GAIA's home belongs in *roots* and can't be made.
        """
        from gaia.home import gaia_home  # deferred: gaia.home imports the agents

        self.roots = tuple(roots)
        # There before the search, so it is hidden and never taken for the command's.
        home = _real(str(gaia_home()))
        if any(_inside(home, root) for root in self.roots):
            try:
                os.makedirs(home, exist_ok=True)
            except OSError as exc:
                raise FenceUnavailable(f"GAIA can't make {home} ({exc}).") from exc
        found = _search(self.roots)
        self._caches = found.caches
        self._unreadable = set(found.unreadable)
        self._gitdirs = set(found.gitdirs)
        self.unverified: List[str] = []
        """Set by :meth:`settle`: paths it could not check or clear, which may
        still hold something that runs code on its own. Not empty means the
        run is unverified and the person must be told."""
        self.kept_out: List[KeptOut] = []
        """Set by :func:`command_argv`: the ``.env`` files the command can't open."""
        self.closed: List[str] = []
        """Set by :func:`command_argv`: the folders it finds empty, because GAIA
        couldn't search them."""
        self._marks: Dict[str, Optional[_Mark]] = {}
        for path in [*found.paths, *found.gitdirs]:
            self._marks.setdefault(path, _identity(path))
        # What a link inside the workspace points to is what really runs.
        for path, mark in list(self._marks.items()):
            if mark is not None and mark.link is not None:
                try:
                    target = _real(path)
                except OSError as exc:
                    logger.debug("%s leads nowhere that can be read: %s", path, exc)
                    continue
                if any(_inside(target, root) for root in self.roots):
                    self._marks.setdefault(target, _identity(target))
        self._where: Optional[str] = None

    @property
    def read_only(self) -> List[str]:
        """The paths to mount read-only: every one found, but links (their
        targets are mounted instead) and git folders (git writes in them)."""
        return _outermost(
            [
                path
                for path, mark in self._marks.items()
                if mark is not None and mark.link is None and path not in self._gitdirs
            ]
        )

    def checks(self, path: str) -> bool:
        """Whether :meth:`settle` looks at *path*: it is a marked path, or in a
        marked folder that isn't a git folder."""
        if path in self._marks:
            return True
        folder = os.path.dirname(path)
        while folder != path:
            if folder in self._marks and folder not in self._gitdirs:
                return True
            path, folder = folder, os.path.dirname(folder)
        return False

    @property
    def unsearched(self) -> List[str]:
        """The folders that couldn't be searched. Each is an empty read-only
        folder in the fence, so a command can't open one up, read or plant
        something in it and shut it again."""
        return sorted(self._unreadable)

    def kept_out_note(self, output: str, command: str = "") -> str:
        """What the result of a failed *command* says about the files and folders
        kept out; empty unless *output* mentions one, or a refused file.

        The files *output* mentions come first, then those nearest the top of
        the workspace.
        """
        parts: List[str] = []
        mentioned = {kept.path for kept in self.kept_out if kept.mentioned_in(output)}
        if self.kept_out and (mentioned or _REFUSED.search(output)):

            def order(kept: KeptOut) -> Tuple[bool, bool, int, str]:
                root = next((r for r in self.roots if _inside(kept.path, r)), None)
                name = os.path.relpath(kept.path, root) if root else kept.path
                depth = kept.path.count(os.sep)
                return kept.path not in mentioned, name not in output, depth, kept.path

            names = [kept.shown for kept in sorted(self.kept_out, key=order)]
            parts.append(
                "GAIA keeps .env files out of the workspace sandbox unless they "
                "are checked into git and unchanged, so a command there can't "
                f"open {_listed(names)}."
            )
            if mentioned and _GIT_COMMAND.search(command):
                parts.append(
                    "git can't read such a file there either: name the files to "
                    "add in `git add`."
                )
        folders = [
            folder
            for folder in self.closed
            if re.search(_word(folder) + r"(?=[/:'\"’])", output)
        ]
        if folders:
            parts.append(
                "GAIA can't search these folders, so they are empty in the "
                f"workspace sandbox: {_listed(folders)}."
            )
        return " ".join(parts)

    def settle(self) -> Tuple[List[str], Optional[str]]:
        """Set aside what the command left at a code-running path.

        Returns ``(paths set aside, folder they went to)``. Never raises: a path
        that can't be moved is removed, and one that can't be either, or a
        folder that can't be searched, goes to :attr:`unverified`.
        """
        self.unverified = []
        found = self._search_after()
        # A new git folder that isn't hidden (a bare repository made by a
        # test) holds nothing the person runs by accident, as a file edit sees it.
        unhidden_new = [
            gitdir
            for gitdir in found.gitdirs
            if gitdir not in self._marks and not self._hidden(gitdir)
        ]
        candidates = {
            path
            for path in [*found.paths, *found.gitdirs, *self._marks]
            if not any(_inside(path, gitdir) for gitdir in unhidden_new)
        }
        # Only what was mounted can't have been freed, so only that keeps its
        # identity for sure: a link the command deleted may lend its inode
        # number to the file that replaced it.
        originals = {
            mark.ident: path
            for path, mark in self._marks.items()
            if mark is not None and mark.link is None
        }
        now_at: Dict[Tuple[int, int], str] = {}
        for path in candidates:
            mark = _identity(path)
            if mark is not None and mark.ident in originals:
                now_at.setdefault(mark.ident, path)
        set_aside: List[str] = []
        restore: List[str] = []
        for path in sorted(candidates, key=lambda p: (p.count(os.sep), p)):
            before = self._marks.get(path)
            now = _identity(path)
            if now is None and not _missing(path):
                self._open_to_owner(os.path.dirname(path))
                now = _identity(path)
                if now is None and not _missing(path):
                    self.unverified.append(path)
                    continue
            if now is None:
                if before is not None:
                    restore.append(path)
                continue
            if before is not None and now == before:
                continue
            if now.ident in originals:
                continue  # the person's own, moved here with a renamed folder
            if self._move_away(path):
                set_aside.append(path)
            else:
                self.unverified.append(path)
            if before is not None:
                restore.append(path)
        for path in restore:
            self._put_back(path, now_at)
        if self.unverified:
            logger.error(
                "Workspace sandbox could not check or clear %s after a run",
                ", ".join(self.unverified),
            )
        return set_aside, (self._where if set_aside else None)

    def _search_after(self) -> _Found:
        """Search every entry, however many. A folder the command made unlistable
        is opened to its owner and searched again; one that stays shut is
        :attr:`unverified`."""
        opened: Set[str] = set()
        while True:
            try:
                found = _search(self.roots, self._caches, capped=False)
            except OSError as exc:
                logger.error("Workspace sandbox search after a run failed: %s", exc)
                self.unverified.extend(self.roots)
                return _Found([], [], self._caches, [])
            shut = [f for f in found.unreadable if f not in self._unreadable]
            retry = [f for f in shut if f not in opened]
            if not retry:
                self.unverified.extend(shut)
                return found
            for folder in retry:
                opened.add(folder)
                self._open_to_owner(folder)

    def _open_to_owner(self, folder: str) -> None:
        """Give the owner back read, write and search on *folder* and each
        folder above it up to its workspace folder, where the run took them."""
        root = next((r for r in self.roots if _inside(folder, r)), None)
        if root is None:
            return
        chain = [folder]
        while chain[-1] != root:
            parent = os.path.dirname(chain[-1])
            if parent == chain[-1]:
                break
            chain.append(parent)
        for path in reversed(chain):
            try:
                st = os.lstat(path)
                if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
                    return
                os.chmod(path, stat.S_IMODE(st.st_mode) | stat.S_IRWXU)
            except OSError as exc:
                logger.error("Could not open %s to check it (%s)", path, exc)
                return

    def _hidden(self, path: str) -> bool:
        for root in self.roots:
            if _inside(path, root):
                parts = os.path.relpath(path, root).split(os.sep)
                return any(part.startswith(".") for part in parts)
        return False

    def _move_away(self, path: str) -> bool:
        if self._where is None:
            from gaia.home import gaia_home  # deferred: gaia.home imports the agents

            stamp = time.strftime("%Y%m%d-%H%M%S")
            self._where = os.path.join(
                str(gaia_home()),
                "workspace-set-aside",
                f"{stamp}-{os.getpid()}-{id(self):x}",
            )
        root = next((r for r in self.roots if _inside(path, r)), os.path.dirname(path))
        dest = os.path.join(
            self._where, os.path.basename(root), os.path.relpath(path, root)
        )
        try:
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            shutil.move(path, dest)
            logger.warning("Workspace sandbox set aside %s (now %s)", path, dest)
            return True
        except OSError as exc:
            logger.error("Could not set aside %s (%s); removing it", path, exc)
        try:
            if os.path.isdir(path) and not os.path.islink(path):
                shutil.rmtree(path)
            else:
                os.unlink(path)
            return True
        except OSError as exc:
            logger.error("Could not remove %s either (%s)", path, exc)
            return False

    def _put_back(self, path: str, now_at: Dict[Tuple[int, int], str]) -> None:
        mark = self._marks.get(path)
        if mark is None or os.path.lexists(path):
            return
        if not os.path.isdir(os.path.dirname(path)):
            return  # its folder was renamed and not made again: it stays with it
        try:
            if mark.link is not None:
                os.symlink(mark.link, path)
                return
            moved = now_at.get(mark.ident)
            current = _identity(moved) if moved else None
            if moved and moved != path and current and current.ident == mark.ident:
                os.rename(moved, path)
        except OSError as exc:
            logger.error("Could not put %s back (%s)", path, exc)


def command_argv(
    command: str,
    cwd: str,
    roots: Sequence[str],
    withheld: Sequence[str] = (),
    scratch: Optional[str] = None,
    guard: Optional[WorkspaceGuard] = None,
) -> List[str]:
    """The argv that runs *command* with ``/bin/sh -c`` inside the fence.

    *withheld* are folders the user took back from the chat: hidden like
    credentials, even inside a workspace folder. *scratch* is the agent's own
    scratch folder, writable too: the agent writes there without asking, and a
    command must find what it wrote. *guard* says what to mount read-only;
    pass the one you :meth:`~WorkspaceGuard.settle` once the command exits,
    or what the command creates at a code-running path is never set aside.
    Its ``kept_out`` then lists the ``.env`` files the command can't open.

    Raises:
        FenceUnavailable: no fence on this PC, *cwd* is outside the workspace,
            the workspace is too large to guard, or its ``.env`` files can't
            be kept out.
    """
    reason = unavailable_reason()
    if reason is not None:
        raise FenceUnavailable(reason)
    writable = usable_roots(roots)
    if fenced_folder(cwd, writable) is None:
        raise FenceUnavailable(
            f"{cwd} is outside the workspace folders, so it can't run fenced."
        )
    if guard is None or set(guard.roots) != set(writable):
        guard = WorkspaceGuard(writable)
    opened = list(writable)
    if scratch and os.path.isdir(scratch):
        opened.append(_real(scratch))
    read_only = guard.read_only
    _refuse_too_many(3 * len(read_only))
    # Searched here, not with the guard, to be as close to the run as possible.
    env_files, shut_folders = _env_files(guard)
    closed = _outermost([*guard.unsearched, *shut_folders])
    _check_closed(closed, _real(cwd))
    # Made before the hidden paths are read, so its folder is one of them.
    shut_file = _shut_file() if env_files else ""

    def fence(flag: str, files: Sequence[str]) -> Tuple[List[str], List[str]]:
        return _fence(flag, opened, read_only, withheld, files, closed, shut_file)

    left_open: Dict[str, _Stamp] = {}
    if env_files:
        look, _ = fence("--ro-bind", [*env_files])
        env_files, left_open = _still_closed(
            env_files, writable, lambda top: [*look, "--chdir", top, "--"]
        )
    argv, mounted = fence("--bind", [*env_files])
    guard.kept_out = [env_files[path] for path in mounted if path in env_files]
    shut = set(closed)
    guard.closed = [path for path in mounted if path in shut]
    _check_unchanged(left_open)
    return [*argv, "--chdir", _real(cwd), "--", "/bin/sh", "-c", command]


def _refuse_too_many(args: int) -> None:
    """Raise FenceUnavailable when bubblewrap won't take *args* arguments."""
    if args + _PROGRAM_ARGS > _MAX_ARGS:
        raise FenceUnavailable(
            "the workspace folders hold too many .env and other hidden files to "
            "protect each one from a sandboxed command."
        )


def _check_closed(folders: Sequence[str], cwd: str) -> None:
    """Raise FenceUnavailable when a folder that can't be searched can't be
    mounted over either, or the command would start in it."""
    for folder in folders:
        try:
            mountable = stat.S_ISDIR(os.lstat(folder).st_mode)
        except OSError:
            mountable = False
        if not mountable or _inside(cwd, folder):
            raise FenceUnavailable(
                f"GAIA can't check {folder} for .env files, so it can't run this "
                "command in the workspace sandbox."
            )


def _fence(
    flag: str,
    opened: Sequence[str],
    read_only: Sequence[str],
    withheld: Sequence[str],
    env_files: Sequence[str],
    closed: Sequence[str],
    shut_file: str,
) -> Tuple[List[str], List[str]]:
    """The argv up to the folder to start in, and which hidden paths it mounts over.

    *flag* (``--bind`` or ``--ro-bind``) mounts the *opened* folders. *shut_file*
    goes over each of *env_files*, and an empty folder over each of *closed*.

    Raises:
        FenceUnavailable: more mounts than bubblewrap takes.
    """
    argv = [
        shutil.which(BWRAP) or BWRAP,
        *_namespace_args(),
        "--ro-bind",
        "/",
        "/",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--tmpfs",
        "/tmp",
    ]
    # GAIA's own temp folder holds the secrets it hands its children.
    emptied = ["/tmp", "/dev", "/proc"]
    run_args, run_emptied, run_kept = _run_mounts()
    argv += run_args
    emptied += run_emptied
    temp = _real(tempfile.gettempdir())
    if not _inside(temp, "/tmp"):
        argv += ["--tmpfs", temp]
        emptied.append(temp)
    for folder in opened:
        argv += [flag, folder, folder]
    # What keeps code-running paths and secrets out of reach, in mount order.
    # The flag is False for a path a hidden folder's mount already covers.
    protect: List[Tuple[str, List[str], bool]] = []
    for path in read_only:
        protect.append((path, ["--ro-bind", path, path], True))
    # Last, so a workspace folder can never reopen what is hidden.
    hidden = sorted(
        {
            *hidden_paths(),
            *(_real(p) for p in withheld if os.path.lexists(p)),
            *env_files,
            *closed,
        }
    )
    kept_shut = set(env_files)
    mounted: List[str] = []
    # Programs expect the runtime folder to exist: it stays, empty, as before.
    runtime = os.environ.get("XDG_RUNTIME_DIR", "").strip()
    kept_empty = {_real(runtime)} if runtime else set()
    hidden_folders: Set[str] = set()
    for path in hidden:
        covered = _under(path, hidden_folders)
        # Gone with an emptied folder, unless a folder opened after it brought it back.
        reopened = any(_inside(path, folder) for folder in [*opened, *run_kept])
        emptied_with = any(_inside(path, folder) for folder in emptied)
        if emptied_with and not reopened and path not in kept_empty:
            continue
        if os.path.isdir(path):
            mount = ["--tmpfs", path]
            # Left writable when the temp folder must be made inside it.
            if not _inside(temp, path):
                mount += ["--remount-ro", path]
            if not covered:
                hidden_folders.add(path)
        else:
            source = shut_file if path in kept_shut else "/dev/null"
            mount = ["--ro-bind", source, path]
        protect.append((path, mount, not covered))
        if not covered:
            mounted.append(path)
    for _, mount, now in protect:
        if now:
            argv += mount
    # A temp folder inside a hidden one (TMPDIR under the runtime folder) is
    # mounted again on top, with any opened folder inside it and what that
    # folder's protection mounted over it.
    if _under(temp, hidden_folders):
        argv += ["--tmpfs", temp]
        rebound = [folder for folder in opened if _inside(folder, temp)]
        for folder in rebound:
            argv += [flag, folder, folder]
        for path, mount, _ in protect:
            if any(_inside(path, folder) for folder in rebound):
                argv += mount
    for name in _UNSET_IN_FENCE:
        argv += ["--unsetenv", name]
    _refuse_too_many(len(argv))
    return argv, mounted


def _run_mounts() -> Tuple[List[str], List[str], List[str]]:
    """Empty ``/run`` (and ``/var/run`` where it is its own folder), then bring
    back read-only what programs need from it: :data:`_RUN_KEPT` and each
    ``PATH`` folder under it.

    Returns ``(argv, emptied folders, folders brought back)``.
    """
    argv: List[str] = []
    emptied: List[str] = []
    for folder in _RUN_FOLDERS:
        if os.path.isdir(folder) and not os.path.islink(folder):
            argv += ["--tmpfs", folder]
            emptied.append(folder)
    kept: List[str] = []
    wanted = list(_RUN_KEPT)
    wanted += [
        os.path.normpath(folder)
        for folder in os.environ.get("PATH", "").split(os.pathsep)
        if os.path.isabs(folder)
    ]
    # Read-only stops writes, not connecting: a socket in a folder brought back
    # stays reachable unless :func:`hidden_paths` names it, which mounts last.
    for path in wanted:
        # Strictly inside: bringing back a whole emptied folder would undo it.
        if not any(_inside(path, f) and path != f for f in emptied):
            continue
        if any(_inside(path, folder) for folder in kept):
            continue
        if os.path.islink(path):
            try:
                argv += ["--symlink", os.readlink(path), path]
            except OSError as exc:
                logger.warning("Workspace sandbox left out %s (%s)", path, exc)
                continue
        elif os.path.isdir(path):
            argv += ["--ro-bind", _real(path), path]
        else:
            continue
        kept.append(path)
    return argv, emptied, kept


def reset_probe() -> None:
    """Forget the probe result. Tests only."""
    global _probe, _proven_shut  # pylint: disable=global-statement
    with _probe_lock:
        _probe = None
        _proven_shut = None
