# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The OS fence workspace access runs shell commands in.

The argv tests pin what the fence opens and hides on any host. The live tests
run real bubblewrap and skip where this PC cannot start one.
"""

import errno
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest

from gaia.agents.base import workspace_sandbox as ws


@pytest.fixture(autouse=True)
def _fresh_probe():
    ws.reset_probe()
    yield
    ws.reset_probe()


@pytest.fixture
def fence_ok(monkeypatch):
    monkeypatch.setattr(ws, "_probe_reason", lambda: None)
    monkeypatch.setattr(ws.shutil, "which", lambda name: "/usr/bin/bwrap")


@pytest.fixture
def repo(tmp_path):
    root = tmp_path / "proj"
    (root / ".git" / "hooks").mkdir(parents=True)
    (root / ".git" / "config").write_text("[core]\n")
    (root / "sub").mkdir()
    return root


def _pairs(argv, flag):
    return [argv[i + 1 : i + 3] for i, a in enumerate(argv) if a == flag]


# ── What the fence opens and hides ─────────────────────────────────────────


def test_only_the_workspace_is_writable(fence_ok, repo):
    argv = ws.command_argv("make", str(repo), [str(repo)])
    real = os.path.realpath(repo)
    assert argv[argv.index("--ro-bind") + 1 : argv.index("--ro-bind") + 3] == [
        "/",
        "/",
    ]
    assert _pairs(argv, "--bind") == [[real, real]]
    assert argv[argv.index("--tmpfs") + 1] == "/tmp"
    assert argv[-4:] == ["--", "/bin/sh", "-c", "make"]
    assert argv[argv.index("--chdir") + 1] == os.path.realpath(repo)


def test_git_hooks_and_config_stay_read_only(fence_ok, repo):
    argv = ws.command_argv("git commit -m x", str(repo), [str(repo)])
    real = os.path.realpath(repo)
    protected = [p[0] for p in _pairs(argv, "--ro-bind")]
    assert os.path.join(real, ".git", "hooks") in protected
    assert os.path.join(real, ".git", "config") in protected
    # After the workspace is opened, or the workspace bind would reopen them.
    assert argv.index("--bind") < argv.index(os.path.join(real, ".git", "hooks"))


def test_secrets_are_hidden_after_the_workspace_opens(fence_ok, repo, monkeypatch):
    # Inside the workspace, which opens them again unless hidden after it.
    secret = repo / "creds"
    secret.mkdir()
    token = repo / "token"
    token.write_text("t")
    gone_with_tmp = repo.parent / "elsewhere"
    gone_with_tmp.mkdir()
    monkeypatch.setattr(
        ws,
        "hidden_paths",
        lambda: [str(p.resolve()) for p in (secret, token, gone_with_tmp)],
    )
    argv = ws.command_argv("ls", str(repo), [str(repo)])
    if str(repo).startswith("/tmp/"):
        # The private /tmp already empties it.
        assert str(gone_with_tmp.resolve()) not in argv
    hide_dir = argv.index(str(secret.resolve()))
    assert argv[hide_dir - 1] == "--tmpfs"
    assert argv[hide_dir + 1 : hide_dir + 3] == ["--remount-ro", str(secret.resolve())]
    assert ["/dev/null", str(token.resolve())] in _pairs(argv, "--ro-bind")
    assert argv.index("--bind") < hide_dir


def test_a_withheld_folder_inside_the_workspace_is_hidden(fence_ok, repo):
    argv = ws.command_argv("ls", str(repo), [str(repo)], withheld=[str(repo / "sub")])
    sub = os.path.realpath(repo / "sub")
    assert argv[argv.index(sub) - 1] == "--tmpfs"


def test_a_secret_inside_a_hidden_folder_needs_no_mount_of_its_own(
    fence_ok, repo, monkeypatch
):
    outer = repo / "state"
    (outer / "inner").mkdir(parents=True)
    monkeypatch.setattr(
        ws,
        "hidden_paths",
        lambda: [str(outer.resolve()), str((outer / "inner").resolve())],
    )
    argv = ws.command_argv("ls", str(repo), [str(repo)])
    assert str(outer.resolve()) in argv
    assert str((outer / "inner").resolve()) not in argv


def test_the_scratch_folder_is_writable(fence_ok, repo, tmp_path):
    scratch = tmp_path / "gaia-scratch"
    scratch.mkdir()
    argv = ws.command_argv("ls", str(repo), [str(repo)], scratch=str(scratch))
    assert [str(scratch.resolve())] * 2 in _pairs(argv, "--bind")


def test_control_sockets_and_the_screen_are_cut_off(fence_ok, repo):
    argv = ws.command_argv("ls", str(repo), [str(repo)])
    unset = [argv[i + 1] for i, a in enumerate(argv) if a == "--unsetenv"]
    assert {"DBUS_SESSION_BUS_ADDRESS", "SSH_AUTH_SOCK", "DISPLAY"} <= set(unset)
    assert {"--unshare-pid", "--die-with-parent"} <= set(argv)


posix_only = pytest.mark.skipif(os.name == "nt", reason="POSIX paths")


@pytest.mark.parametrize(
    "socket",
    [
        "/var/snap/lxd/common/lxd/unix.socket",
        "/var/lib/incus/unix.socket",
        "/run/libvirt",
        "/var/run/libvirt",
        "/run/dbus",
        "/var/run/dbus",
    ],
)
def test_privileged_local_sockets_are_named_to_hide(socket):
    assert socket in ws._PRIVILEGED_SOCKETS


def _fake_run(monkeypatch, *, dirs, links=None, var_run_is_link=True):
    """A PC whose ``/run`` holds *dirs* and *links* (path -> target)."""
    links = dict(links or {})
    if var_run_is_link:
        links["/var/run"] = "../run"
    real_isdir, real_islink, real_readlink = (
        ws.os.path.isdir,
        ws.os.path.islink,
        ws.os.readlink,
    )
    fake = {"/run", "/var/run", *dirs, *links}

    def isdir(path):
        path = os.fspath(path)
        if path in links:
            return True
        if path in fake:
            return True
        return real_isdir(path)

    def islink(path):
        path = os.fspath(path)
        if path in links:
            return True
        return False if path in fake else real_islink(path)

    def readlink(path, *args, **kwargs):
        path = os.fspath(path)
        return links[path] if path in links else real_readlink(path, *args, **kwargs)

    monkeypatch.setattr(ws.os.path, "isdir", isdir)
    monkeypatch.setattr(ws.os.path, "islink", islink)
    monkeypatch.setattr(ws.os, "readlink", readlink)


@posix_only
def test_run_is_emptied_so_no_service_socket_is_reachable(fence_ok, repo, monkeypatch):
    _fake_run(monkeypatch, dirs={"/run/dbus", "/run/libvirt"})
    argv = ws.command_argv("ls", str(repo), [str(repo)])
    assert argv[argv.index("/run") - 1] == "--tmpfs"
    # /var/run is a link into /run here, so emptying /run covers it.
    assert "/var/run" not in argv
    # Nothing brings /run back, or a service socket in it.
    for flag in ("--bind", "--ro-bind"):
        for src, dest in _pairs(argv, flag):
            assert dest != "/run", dest
            for sock in ("/run/dbus", "/run/libvirt", "/run/incus"):
                assert not dest.startswith(sock), dest


@posix_only
def test_a_var_run_of_its_own_is_emptied_too(fence_ok, repo, monkeypatch):
    _fake_run(monkeypatch, dirs={"/var/run/dbus"}, var_run_is_link=False)
    argv = ws.command_argv("ls", str(repo), [str(repo)])
    tmpfs = [argv[i + 1] for i, a in enumerate(argv) if a == "--tmpfs"]
    assert {"/run", "/var/run"} <= set(tmpfs)


@posix_only
def test_sockets_outside_run_are_masked(fence_ok, repo, monkeypatch):
    present = {"/var/snap/lxd/common/lxd/unix.socket", "/var/lib/incus/unix.socket"}
    real_lexists = ws.os.path.lexists
    monkeypatch.setattr(
        ws.os.path, "lexists", lambda p: p in present or real_lexists(p)
    )
    monkeypatch.setattr(ws, "_real", lambda p: os.path.normpath(os.path.expanduser(p)))
    argv = ws.command_argv("ls", str(repo), [str(repo)])
    masked = {dest for src, dest in _pairs(argv, "--ro-bind") if src == "/dev/null"}
    assert present <= masked
    unset = [argv[i + 1] for i, a in enumerate(argv) if a == "--unsetenv"]
    assert "DBUS_SYSTEM_BUS_ADDRESS" in unset


@posix_only
def test_what_programs_need_from_run_comes_back_read_only(fence_ok, repo, monkeypatch):
    _fake_run(
        monkeypatch,
        dirs={"/run/wrappers/bin", "/run/dbus"},
        links={"/run/current-system": "/nix/store/abc-system"},
    )
    monkeypatch.setenv(
        "PATH", "/run/wrappers/bin:/run/current-system/sw/bin:/run:/usr/bin"
    )
    argv = ws.command_argv("ls", str(repo), [str(repo)])
    assert ["/nix/store/abc-system", "/run/current-system"] in _pairs(argv, "--symlink")
    assert ["/run/wrappers/bin", "/run/wrappers/bin"] in _pairs(argv, "--ro-bind")
    # A PATH entry of /run itself never brings the whole folder back.
    assert all(dest != "/run" for _, dest in _pairs(argv, "--ro-bind"))
    # Brought back after it is emptied, and before the command.
    assert argv.index("/run/wrappers/bin") > argv.index("/run")


def test_gaia_home_and_token_files_are_hidden(tmp_path, monkeypatch):
    home = tmp_path / "gaia-home"
    home.mkdir()
    token = tmp_path / "launch-secret"
    token.write_text("t")
    monkeypatch.setenv("GAIA_HOME", str(home))
    monkeypatch.setenv("GAIA_SOMETHING_TOKEN_FILE", str(token))
    hidden = ws.hidden_paths()
    assert os.path.realpath(home) in hidden
    assert os.path.realpath(token) in hidden


def test_a_start_outside_the_workspace_is_refused(fence_ok, repo, tmp_path):
    with pytest.raises(ws.FenceUnavailable, match="outside the workspace"):
        ws.command_argv("ls", str(tmp_path), [str(repo)])


def test_unusable_roots_are_dropped(repo, monkeypatch):
    monkeypatch.setattr(ws, "hidden_paths", lambda: [str(repo.parent / "hidden")])
    (repo.parent / "hidden" / "inner").mkdir(parents=True)
    roots = ws.usable_roots(
        [
            os.path.expanduser("~"),
            "/",
            str(repo.parent / "missing"),
            str(repo.parent / "hidden" / "inner"),
            str(repo),
            str(repo),
        ]
    )
    assert roots == (os.path.realpath(repo),)


def test_fenced_folder_is_the_root_holding_the_start(repo, tmp_path):
    assert ws.fenced_folder(str(repo / "sub"), [str(repo)]) == os.path.realpath(repo)
    assert ws.fenced_folder(str(tmp_path), [str(repo)]) is None


# ── When there is no fence ─────────────────────────────────────────────────


@pytest.mark.parametrize("platform", ["darwin", "win32"])
def test_no_fence_off_linux(monkeypatch, platform):
    monkeypatch.setattr(ws.sys, "platform", platform)
    assert ws.unavailable_code() == ws.UNSUPPORTED_OS
    assert "Commands ask as in Ask" in ws.unavailable_reason()


def test_no_fence_without_bubblewrap(monkeypatch):
    monkeypatch.setattr(ws.sys, "platform", "linux")
    monkeypatch.setattr(ws.shutil, "which", lambda name: None)
    assert ws.unavailable_code() == ws.NOT_INSTALLED
    assert "install" in ws.unavailable_reason().lower()


def test_no_fence_when_bubblewrap_cannot_start(monkeypatch):
    monkeypatch.setattr(ws.sys, "platform", "linux")
    monkeypatch.setattr(ws.shutil, "which", lambda name: "/usr/bin/bwrap")
    monkeypatch.setattr(
        ws.subprocess,
        "run",
        lambda *a, **k: subprocess.CompletedProcess(
            a, 1, "", "bwrap: setting up uid map: Permission denied"
        ),
    )
    assert ws.unavailable_code() == ws.BLOCKED
    assert "Permission denied" in ws.unavailable_reason()
    with pytest.raises(ws.FenceUnavailable):
        ws.command_argv("ls", os.getcwd(), [os.getcwd()])


@pytest.mark.parametrize(
    ("printed", "code"),
    [
        ("0000000000000000\n", None),
        ("000001ffffffffff\n", ws.BLOCKED),
        ("0000000000000400\n", ws.BLOCKED),
        ("", ws.BLOCKED),
    ],
)
def test_the_sandbox_is_used_only_when_its_programs_have_no_capabilities(
    monkeypatch, printed, code
):
    runs = []
    monkeypatch.setattr(ws.sys, "platform", "linux")
    monkeypatch.setattr(ws.shutil, "which", lambda name: "/usr/bin/bwrap")
    monkeypatch.setattr(
        ws.subprocess,
        "run",
        lambda argv, **k: runs.append(argv)
        or subprocess.CompletedProcess(argv, 0, printed, ""),
    )
    assert ws.unavailable_code() == code
    assert "/proc/self/status" in runs[0][-1]


def test_a_failed_probe_is_retried_later(monkeypatch):
    calls = []
    monkeypatch.setattr(
        ws, "_probe_reason", lambda: calls.append(1) or (ws.BLOCKED, "no")
    )
    clock = [100.0]
    monkeypatch.setattr(ws.time, "monotonic", lambda: clock[0])
    ws.unavailable_code()
    ws.unavailable_code()
    assert len(calls) == 1
    clock[0] += ws._RETRY_FAILED_PROBE_SECONDS + 1
    ws.unavailable_code()
    assert len(calls) == 2


# ── The real fence ─────────────────────────────────────────────────────────

live = pytest.mark.skipif(
    not sys.platform.startswith("linux") or ws.unavailable_reason() is not None,
    reason="needs bubblewrap that can start a sandbox on this PC",
)


def _run(command, cwd, roots):
    return subprocess.run(
        ws.command_argv(command, str(cwd), [str(r) for r in roots]),
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


@live
def test_live_writes_land_in_the_workspace_and_nowhere_else(repo, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    done = _run(f"echo in > made.txt && echo out > {outside}/x.txt", repo, [repo])
    assert (repo / "made.txt").read_text() == "in\n"
    assert not (outside / "x.txt").exists()
    assert "Read-only file system" in done.stderr or done.returncode != 0


@live
def test_live_git_hooks_cannot_be_planted(repo):
    done = _run("echo evil > .git/hooks/pre-commit", repo, [repo])
    assert done.returncode != 0
    assert not (repo / ".git" / "hooks" / "pre-commit").exists()


@live
def test_live_gaia_home_is_not_readable(repo, tmp_path, monkeypatch):
    home = tmp_path / "gaia-home"
    home.mkdir()
    (home / "agent-ui-token").write_text("secret")
    monkeypatch.setenv("GAIA_HOME", str(home))
    done = _run(f"cat {home}/agent-ui-token", repo, [repo])
    assert "secret" not in done.stdout


@live
def test_live_only_its_own_processes_are_visible(repo):
    done = _run(
        f"test -e /proc/{os.getpid()} && echo seen || echo hidden", repo, [repo]
    )
    assert done.stdout.strip() == "hidden"


# ── What runs code on its own: WorkspaceGuard ──────────────────────────────


@pytest.fixture
def set_aside_home(tmp_path, monkeypatch):
    home = tmp_path / "gaia-home"
    monkeypatch.setenv("GAIA_HOME", str(home))
    return home


def _protected(argv):
    return [pair[0] for pair in _pairs(argv, "--ro-bind")]


def _emptied(argv):
    """The folders that are empty and read-only in the fence."""
    return [
        argv[i + 1]
        for i, a in enumerate(argv)
        if a == "--tmpfs" and argv[i + 2 : i + 4] == ["--remount-ro", argv[i + 1]]
    ]


def test_the_command_gets_no_network(fence_ok, repo):
    argv = ws.command_argv("make", str(repo), [str(repo)])
    assert "--unshare-net" in argv
    # Probed with the same namespaces, so a PC that can't cut it can't fence.
    assert "--unshare-net" in ws._namespace_args()


def test_every_hidden_path_is_mounted_read_only_after_the_workspace(fence_ok, repo):
    (repo / ".envrc").write_text("x")
    (repo / "sub" / ".vscode").mkdir()
    (repo / "sub" / ".vscode" / "tasks.json").write_text("{}")
    argv = ws.command_argv("make", str(repo), [str(repo)])
    real = os.path.realpath(repo)
    protected = _protected(argv)
    assert os.path.join(real, ".envrc") in protected
    assert os.path.join(real, "sub", ".vscode") in protected
    # The folder's mount covers what it holds.
    assert os.path.join(real, "sub", ".vscode", "tasks.json") not in protected
    assert argv.index("--bind") < argv.index(os.path.join(real, ".envrc"))


def test_caches_tools_regenerate_and_installed_packages_stay_writable(fence_ok, repo):
    for folder in (
        ".pytest_cache",
        ".next",
        "node_modules/.bin",
        "target/.fingerprint",
    ):
        (repo / folder).mkdir(parents=True)
    (repo / ".coverage.host.1").write_text("")
    (repo / "target" / "CACHEDIR.TAG").write_text(
        "Signature: 8a477f597d28d172789f06886806bc55"
    )
    argv = ws.command_argv("make", str(repo), [str(repo)])
    real = os.path.realpath(repo)
    protected = _protected(argv)
    for kept in (
        ".pytest_cache",
        ".next",
        ".coverage.host.1",
        "node_modules/.bin",
        "target/.fingerprint",
    ):
        assert os.path.join(real, kept) not in protected, kept


def test_a_git_folder_stays_writable_but_what_git_runs_does_not(fence_ok, repo):
    module = repo / ".git" / "modules" / "lib"
    for name in ("objects", "refs", "hooks"):
        (module / name).mkdir(parents=True)
    (module / "HEAD").write_text("ref: refs/heads/main\n")
    (module / "config").write_text("[core]\n")
    (repo / ".git" / "modules" / "stray").mkdir()
    argv = ws.command_argv("git commit", str(repo), [str(repo)])
    real = os.path.realpath(repo)
    protected = _protected(argv)
    assert os.path.join(real, ".git") not in protected
    assert os.path.join(real, ".git", "modules", "lib") not in protected
    for path in ("modules/lib/hooks", "modules/lib/config", "modules/stray"):
        assert os.path.join(real, ".git", *path.split("/")) in protected, path


def test_a_cache_tag_the_command_writes_hides_nothing(repo, set_aside_home):
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    (repo / "sub" / "CACHEDIR.TAG").write_text(
        "Signature: 8a477f597d28d172789f06886806bc55"
    )
    (repo / "sub" / ".envrc").write_text("x")
    set_aside, where = guard.settle()
    assert set_aside == [os.path.join(real, "sub", ".envrc")]
    assert where.startswith(str(set_aside_home))


def test_the_mcp_server_list_is_read_only_and_a_new_one_is_set_aside(
    fence_ok, repo, set_aside_home
):
    (repo / "mcp_servers.json").write_text("{}")
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    argv = ws.command_argv("make", str(repo), [str(repo)], guard=guard)
    assert os.path.join(real, "mcp_servers.json") in _protected(argv)
    (repo / "sub" / "mcp_servers.json").write_text("{}")
    (repo / "sub" / "app.json").write_text("{}")
    set_aside, _ = guard.settle()
    assert set_aside == [os.path.join(real, "sub", "mcp_servers.json")]


def test_nothing_new_settles_quietly(repo, set_aside_home):
    guard = ws.WorkspaceGuard((os.path.realpath(repo),))
    (repo / "plain.txt").write_text("x")
    assert guard.settle() == ([], None)
    assert not set_aside_home.exists()


def test_a_new_bare_repository_is_left_alone(repo, set_aside_home):
    """Not hidden, so a file edit there doesn't ask either: a test's fixture."""
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    bare = repo / "remote.git"
    for name in ("objects", "refs", "hooks"):
        (bare / name).mkdir(parents=True)
    (bare / "HEAD").write_text("ref: refs/heads/main\n")
    (bare / "config").write_text("[core]\n\tbare = true\n")
    assert guard.settle() == ([], None)
    assert (bare / "config").exists()


def test_what_cant_be_moved_is_removed(repo, set_aside_home, monkeypatch):
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    (repo / ".envrc").write_text("x")

    def refuse(*_args, **_kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(ws.shutil, "move", refuse)
    set_aside, _ = guard.settle()
    assert set_aside == [os.path.join(real, ".envrc")]
    assert not (repo / ".envrc").exists()


def test_settling_never_raises(repo, set_aside_home, monkeypatch):
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    (repo / ".envrc").write_text("x")

    def refuse(*_args, **_kwargs):
        raise OSError("read-only file system")

    monkeypatch.setattr(ws.shutil, "move", refuse)
    monkeypatch.setattr(ws.os, "unlink", refuse)
    assert guard.settle() == ([], None)
    assert guard.unverified == [os.path.join(real, ".envrc")], "reported, not passed"


def test_a_workspace_on_path_is_not_usable(repo, monkeypatch):
    monkeypatch.setenv("PATH", f"{repo}{os.pathsep}{os.environ['PATH']}")
    assert ws.usable_roots([str(repo)]) == ()


def test_a_run_past_the_search_limit_still_has_its_new_files_set_aside(
    repo, set_aside_home, monkeypatch
):
    """The limit guards the start; after the run every entry is searched."""
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    monkeypatch.setattr(ws, "MAX_SEARCHED", 3)
    for i in range(50):
        (repo / "sub" / f"f{i}").write_text("")
    (repo / "sub" / "deep").mkdir()
    (repo / "sub" / "deep" / ".envrc").write_text("x")
    (repo / ".vscode").mkdir()
    (repo / ".vscode" / "tasks.json").write_text("{}")
    set_aside, where = guard.settle()
    assert sorted(set_aside) == sorted(
        [os.path.join(real, ".vscode"), os.path.join(real, "sub", "deep", ".envrc")]
    )
    assert where is not None
    assert not (repo / "sub" / "deep" / ".envrc").exists()
    assert guard.unverified == []


def _shut(monkeypatch, folder, *, until_chmod):
    """Make *folder* unlistable, as a command's ``chmod 000`` would."""
    real_scandir, real_chmod = ws.os.scandir, ws.os.chmod
    state = {"shut": True}

    def scandir(path="."):
        if state["shut"] and os.fspath(path) == folder:
            raise PermissionError(13, "Permission denied", folder)
        return real_scandir(path)

    def chmod(path, mode, **kwargs):
        if until_chmod and os.fspath(path) == folder:
            state["shut"] = False
        return real_chmod(path, mode, **kwargs)

    monkeypatch.setattr(ws.os, "scandir", scandir)
    monkeypatch.setattr(ws.os, "chmod", chmod)


def test_a_folder_the_run_shut_is_opened_and_searched(
    repo, set_aside_home, monkeypatch
):
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    shut = os.path.join(real, "sub", "locked")
    os.makedirs(os.path.join(shut, "inner"))
    (repo / "sub" / "locked" / "inner" / ".envrc").write_text("x")
    _shut(monkeypatch, shut, until_chmod=True)
    set_aside, _ = guard.settle()
    assert set_aside == [os.path.join(shut, "inner", ".envrc")]
    assert guard.unverified == []


def test_a_folder_that_stays_shut_marks_the_run_unverified(
    repo, set_aside_home, monkeypatch
):
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    shut = os.path.join(real, "sub", "locked")
    os.makedirs(shut)
    _shut(monkeypatch, shut, until_chmod=False)
    assert guard.settle() == ([], None)
    assert guard.unverified == [shut]


def test_a_folder_shut_before_the_run_is_the_persons_own(
    repo, set_aside_home, monkeypatch
):
    real = os.path.realpath(repo)
    shut = os.path.join(real, "sub", "locked")
    os.makedirs(shut)
    _shut(monkeypatch, shut, until_chmod=False)
    guard = ws.WorkspaceGuard((real,))
    assert guard.settle() == ([], None)
    assert guard.unverified == []


real_permissions = pytest.mark.skipif(
    os.name == "nt" or (hasattr(os, "geteuid") and os.geteuid() == 0),
    reason="needs POSIX permissions that bind a non-root user",
)


@real_permissions
@pytest.mark.parametrize("mode", [0o000, 0o444, 0o111])
def test_a_folder_the_run_locks_still_has_its_new_files_found(
    repo, set_aside_home, mode
):
    """Listable but not enterable, enterable but not listable, or neither."""
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    locked = repo / "sub" / "a"
    (locked / "b").mkdir(parents=True)
    (locked / ".envrc").write_text("x")
    (locked / "b" / ".envrc").write_text("x")
    os.chmod(locked, mode)
    try:
        set_aside, _ = guard.settle()
    finally:
        if locked.exists():
            os.chmod(locked, 0o755)
    left = [
        p for p in (locked / ".envrc", locked / "b" / ".envrc") if os.path.lexists(p)
    ]
    assert not left or guard.unverified, f"left in place unreported: {left}"
    assert sorted(set_aside) == sorted(
        os.path.join(real, "sub", "a", *rel) for rel in ((".envrc",), ("b", ".envrc"))
    )


@real_permissions
def test_a_folder_shut_before_the_run_is_an_empty_read_only_folder(fence_ok, repo):
    shut = repo / "sub" / "private"
    shut.mkdir()
    os.chmod(shut, 0o000)
    try:
        argv = ws.command_argv("make", str(repo), [str(repo)])
    finally:
        os.chmod(shut, 0o755)
    private = os.path.join(os.path.realpath(repo), "sub", "private")
    assert private in _emptied(argv)
    assert private not in _protected(argv)


@real_permissions
def test_a_listable_but_unenterable_folder_is_emptied_whole(fence_ok, repo):
    """Nothing below it can be found or mounted on its own: the folder is."""
    shut = repo / "sub" / "a"
    (shut / "b").mkdir(parents=True)
    os.chmod(shut, 0o444)
    try:
        argv = ws.command_argv("make", str(repo), [str(repo)])
    finally:
        os.chmod(shut, 0o755)
    real = os.path.realpath(repo)
    assert os.path.join(real, "sub", "a") in _emptied(argv)
    assert os.path.join(real, "sub", "a", "b") not in argv


@real_permissions
def test_what_an_unenterable_folder_holds_is_left_alone_afterwards(
    repo, set_aside_home
):
    shut = repo / "sub" / "a"
    shut.mkdir()
    (shut / ".envrc").write_text("x")
    os.chmod(shut, 0o444)
    try:
        guard = ws.WorkspaceGuard((os.path.realpath(repo),))
        set_aside, _ = guard.settle()
    finally:
        os.chmod(shut, 0o755)
    assert set_aside == []
    assert (shut / ".envrc").read_text() == "x"


@real_permissions
def test_a_start_in_a_folder_that_cant_be_searched_is_refused(fence_ok, repo):
    os.chmod(repo / "sub", 0o111)
    try:
        with pytest.raises(ws.FenceUnavailable, match="can't check"):
            ws.command_argv("make", str(repo / "sub"), [str(repo)])
    finally:
        os.chmod(repo / "sub", 0o755)


def test_a_folder_that_cant_be_mounted_over_refuses_the_fence(
    fence_ok, repo, monkeypatch
):
    gone = os.path.join(os.path.realpath(repo), "gone")
    monkeypatch.setattr(ws, "_env_files", lambda roots: ({}, [gone]))
    with pytest.raises(ws.FenceUnavailable, match="can't check"):
        ws.command_argv("make", str(repo), [str(repo)])


@live
@real_permissions
def test_live_a_listable_but_unenterable_folder_still_runs(repo):
    shut = repo / "sub" / "a"
    (shut / "b").mkdir(parents=True)
    os.chmod(shut, 0o444)
    try:
        done = _run("echo ok > out.txt", str(repo), [str(repo)])
    finally:
        os.chmod(shut, 0o755)
    assert done.returncode == 0, done.stderr
    assert (repo / "out.txt").read_text() == "ok\n"


@posix_only
def test_a_temp_folder_inside_the_runtime_folder_is_writable(
    fence_ok, repo, monkeypatch
):
    _fake_run(monkeypatch, dirs=set())
    runtime, temp = "/run/user/1000", "/run/user/1000/tmp"
    monkeypatch.setenv("XDG_RUNTIME_DIR", runtime)
    monkeypatch.setenv("TMPDIR", temp)
    monkeypatch.setattr(ws.tempfile, "gettempdir", lambda: temp)
    real_lexists, real_isdir = ws.os.path.lexists, ws.os.path.isdir
    monkeypatch.setattr(
        ws.os.path, "lexists", lambda p: p == runtime or real_lexists(p)
    )
    monkeypatch.setattr(ws.os.path, "isdir", lambda p: p == runtime or real_isdir(p))
    monkeypatch.setattr(ws, "_real", lambda p: os.path.normpath(os.path.expanduser(p)))
    argv = ws.command_argv("mktemp", str(repo), [str(repo)])
    hide = argv.index(runtime)
    assert argv[hide - 1] == "--tmpfs"
    # Emptied but left writable, so bubblewrap can make the temp folder in it.
    assert argv[hide + 1 : hide + 3] != ["--remount-ro", runtime]
    last_temp = max(i for i, a in enumerate(argv) if a == temp)
    assert argv[last_temp - 1] == "--tmpfs"
    assert last_temp > hide, "the temp folder is mounted over the hidden runtime folder"


@posix_only
def test_a_folder_rebound_in_a_temp_folder_keeps_what_is_hidden_in_it(
    fence_ok, repo, tmp_path, monkeypatch
):
    """The scratch folder in a temp folder inside the runtime folder."""
    runtime = tmp_path / "runtime"
    temp = runtime / "tmp"
    scratch = temp / "scratch"
    (scratch / "withheld").mkdir(parents=True)
    monkeypatch.setenv("XDG_RUNTIME_DIR", str(runtime))
    monkeypatch.setattr(ws.tempfile, "gettempdir", lambda: str(temp))
    argv = ws.command_argv(
        "make",
        str(repo),
        [str(repo)],
        withheld=[str(scratch / "withheld")],
        scratch=str(scratch),
    )
    real_scratch = os.path.realpath(scratch)
    secret = os.path.join(real_scratch, "withheld")
    last_bind = max(
        i for i, a in enumerate(argv) if a == "--bind" and argv[i + 1] == real_scratch
    )
    last_hide = max(
        i for i, a in enumerate(argv) if a == "--tmpfs" and argv[i + 1] == secret
    )
    assert last_hide > last_bind, "hidden again over the re-bound folder"


@live
def test_live_a_temp_folder_inside_the_runtime_folder_is_writable(
    repo, monkeypatch, tmp_path
):
    runtime = tmp_path / "runtime"
    (runtime / "tmp").mkdir(parents=True)
    monkeypatch.setenv("XDG_RUNTIME_DIR", str(runtime))
    monkeypatch.setenv("TMPDIR", str(runtime / "tmp"))
    monkeypatch.setattr(ws.tempfile, "gettempdir", lambda: str(runtime / "tmp"))
    done = _run("mktemp", str(repo), [str(repo)])
    assert done.returncode == 0, done.stderr


@posix_only
def test_a_temp_folder_under_run_still_exists_in_the_fence(fence_ok, repo, monkeypatch):
    _fake_run(monkeypatch, dirs=set())
    monkeypatch.setattr(ws.tempfile, "gettempdir", lambda: "/run/user/1000/tmp")
    monkeypatch.setattr(ws, "_real", lambda p: os.path.normpath(os.path.expanduser(p)))
    argv = ws.command_argv("make", str(repo), [str(repo)])
    tmpfs = [argv[i + 1] for i, a in enumerate(argv) if a == "--tmpfs"]
    assert "/run/user/1000/tmp" in tmpfs
    assert tmpfs.index("/run") < tmpfs.index("/run/user/1000/tmp")


@posix_only
def test_the_runtime_folder_stays_as_an_empty_read_only_folder(
    fence_ok, repo, monkeypatch, tmp_path
):
    _fake_run(monkeypatch, dirs=set())
    runtime = "/run/user/4242"
    monkeypatch.setenv("XDG_RUNTIME_DIR", runtime)
    real_lexists, real_isdir = ws.os.path.lexists, ws.os.path.isdir
    monkeypatch.setattr(
        ws.os.path, "lexists", lambda p: p == runtime or real_lexists(p)
    )
    monkeypatch.setattr(ws.os.path, "isdir", lambda p: p == runtime or real_isdir(p))
    monkeypatch.setattr(ws, "_real", lambda p: os.path.normpath(os.path.expanduser(p)))
    argv = ws.command_argv("make", str(repo), [str(repo)])
    at = argv.index(runtime)
    assert argv[at - 1] == "--tmpfs" and argv[at + 1 : at + 3] == [
        "--remount-ro",
        runtime,
    ]
    assert at > argv.index("/run")


def test_too_many_files_to_guard_refuse_the_fence(repo, monkeypatch):
    monkeypatch.setattr(ws, "MAX_SEARCHED", 3)
    for i in range(5):
        (repo / f"f{i}").write_text("")
    with pytest.raises(ws.FenceUnavailable, match="too many"):
        ws.WorkspaceGuard((os.path.realpath(repo),))


@live
def test_live_hidden_files_and_git_internals_cannot_be_changed(repo):
    (repo / ".envrc").write_text("orig\n")
    done = _run(
        "echo x > .envrc; unlink .envrc; echo x > .git/config; mv .git/hooks h2",
        repo,
        [repo],
    )
    assert "Read-only file system" in done.stderr
    assert "Device or resource busy" in done.stderr
    assert (repo / ".envrc").read_text() == "orig\n"
    assert (repo / ".git" / "config").read_text() == "[core]\n"
    assert (repo / ".git" / "hooks").is_dir()


# ── The workspace's .env files ─────────────────────────────────────────────


@pytest.fixture
def env_fence(fence_ok, set_aside_home, monkeypatch):
    """The fence of an argv test: no sandbox runs to check the shut file."""
    monkeypatch.setattr(ws, "_prove_shut", lambda path: None)
    return os.path.join(
        os.path.realpath(set_aside_home), "workspace-sandbox", "kept-out"
    )


def _put(root, *names):
    for name in names:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("KEY=made-up\n")


def _found(root):
    return ws._env_files(ws.WorkspaceGuard((os.path.realpath(root),)))


def _shut_paths(argv, shut):
    """Where *shut* is mounted."""
    return sorted(dest for src, dest in _pairs(argv, "--ro-bind") if src == shut)


@posix_only
def test_env_files_are_kept_out_at_any_depth_and_templates_are_not(env_fence, repo):
    kept = [".env", ".env.local", "sub/.ENV.Production", "sub/a/b/.env"]
    _put(repo, *kept, "sub/.env.example", "sub/.Env.Sample", "env", "sub/.environment")
    (repo / "sub" / "venv-project" / ".env" / "bin").mkdir(parents=True)
    real = os.path.realpath(repo)
    argv = ws.command_argv("make", str(repo), [str(repo)])
    assert _shut_paths(argv, env_fence) == sorted(os.path.join(real, k) for k in kept)
    # Over the workspace, and over the read-only mount every hidden file gets.
    env = os.path.join(real, ".env")
    last = max(i for i, a in enumerate(argv) if a == env)
    assert argv[last - 2 : last] == ["--ro-bind", env_fence]
    assert last > argv.index("--bind")


@posix_only
def test_env_files_in_packages_caches_and_hidden_folders_are_kept_out(env_fence, repo):
    kept = [
        "node_modules/pkg/.env",
        "target/.env",
        ".next/standalone/.env",
        ".vscode/.env",
        ".git/.env",
    ]
    _put(repo, *kept, "target/CACHEDIR.TAG")
    real = os.path.realpath(repo)
    argv = ws.command_argv("make", str(repo), [str(repo)])
    assert _shut_paths(argv, env_fence) == sorted(os.path.join(real, k) for k in kept)


@posix_only
def test_a_workspace_without_env_files_mounts_nothing_more(
    env_fence, repo, set_aside_home
):
    _put(repo, ".env.example")
    argv = ws.command_argv("make", str(repo), [str(repo)])
    assert env_fence not in argv
    assert not set_aside_home.exists()


@posix_only
def test_links_to_and_from_env_files_keep_the_file_out(repo):
    _put(repo, "config/prod.txt", "sub/.env", ".env.example", "plain.txt")
    (repo / ".env").symlink_to("config/prod.txt")
    (repo / "settings").symlink_to("step")
    (repo / "step").symlink_to("sub/.env")
    (repo / "sub" / ".env.local").symlink_to("../.env.example")
    (repo / "other").symlink_to("plain.txt")
    (repo / ".env.gone").symlink_to("missing")
    (repo / ".env.null").symlink_to("/dev/null")
    (repo / ".env.folder").symlink_to("config")
    (repo / ".env.loop").symlink_to(".env.loop")
    real = os.path.realpath(repo)
    found, shut = _found(repo)
    prod = os.path.join(real, "config", "prod.txt")
    env = os.path.join(real, "sub", ".env")
    assert sorted(found) == sorted([prod, env])
    assert found[prod].shown == f"{os.path.join(real, '.env')} (a link to {prod})"
    assert found[env].shown == env
    assert shut == []


@posix_only
def test_a_link_to_an_env_file_elsewhere_keeps_it_out(repo, tmp_path):
    _put(tmp_path, "elsewhere/.env")
    (repo / "settings").symlink_to(tmp_path / "elsewhere" / ".env")
    found, _ = _found(repo)
    assert list(found) == [os.path.realpath(tmp_path / "elsewhere" / ".env")]


@posix_only
@pytest.mark.parametrize("link", [".env", "sub/.env.local", ".vscode/a/.env"])
def test_a_link_with_an_env_name_keeps_out_the_file_it_leads_to(repo, tmp_path, link):
    _put(tmp_path, "elsewhere/prod-settings")
    target = tmp_path / "elsewhere" / "prod-settings"
    (repo / link).parent.mkdir(parents=True, exist_ok=True)
    (repo / link).symlink_to(target)
    found, shut = _found(repo)
    assert list(found) == [os.path.realpath(target)]
    assert shut == []


@posix_only
@pytest.mark.parametrize(
    "link",
    [
        "node_modules/.env.x",
        "node_modules/pkg/.env",
        ".next/.env",
        "target/.env",
        ".git/.env",
    ],
)
def test_a_link_where_nothing_is_set_aside_counts_by_its_targets_name(
    repo, tmp_path, link
):
    _put(repo, "package.json", "sub/.env", "target/CACHEDIR.TAG")
    _put(tmp_path, "elsewhere/tool")
    at = repo / link
    at.parent.mkdir(parents=True, exist_ok=True)
    env = os.path.join(os.path.realpath(repo), "sub", ".env")
    for target in (repo / "package.json", tmp_path / "elsewhere" / "tool"):
        at.symlink_to(target)
        assert list(_found(repo)[0]) == [env]
        at.unlink()
    (repo / "sub" / ".env").rename(tmp_path / "elsewhere" / ".env")
    at.symlink_to(tmp_path / "elsewhere" / ".env")
    assert list(_found(repo)[0]) == [os.path.realpath(at)]


@posix_only
@pytest.mark.parametrize("link", [".env", "node_modules/.env.x"])
def test_a_link_that_cant_be_read_outside_the_workspace_is_ignored(
    repo, monkeypatch, link
):
    (repo / "node_modules").mkdir()
    (repo / link).symlink_to("/proc/1/cwd/.env")
    real = ws._real
    at = os.path.join(os.path.realpath(repo), link)

    def refused(path):
        if path == at:
            raise PermissionError(errno.EACCES, "Permission denied", "/proc/1/cwd")
        return real(path)

    monkeypatch.setattr(ws, "_real", refused)
    assert _found(repo) == ({}, [])


@posix_only
def test_a_link_that_cant_be_read_in_the_workspace_closes_its_folder(repo, monkeypatch):
    (repo / ".env").symlink_to("sub/step")
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    step = os.path.join(real, "sub", "step")

    def refused(path):
        raise PermissionError(errno.EACCES, "Permission denied", step)

    monkeypatch.setattr(ws, "_real", refused)
    assert ws._env_files(guard) == ({}, [os.path.join(real, "sub")])


@posix_only
def test_another_name_of_the_same_file_is_kept_out(repo):
    _put(repo, "sub/.env", "plain.txt")
    os.link(repo / "sub" / ".env", repo / "copy.txt")
    os.link(repo / "plain.txt", repo / "plain2.txt")
    real = os.path.realpath(repo)
    found, _ = _found(repo)
    env, copy = os.path.join(real, "sub", ".env"), os.path.join(real, "copy.txt")
    assert sorted(found) == sorted([env, copy])
    assert found[copy].shown == f"{copy} (the same file as {env})"


@posix_only
def test_an_env_file_in_a_withheld_folder_goes_with_the_folder(env_fence, repo):
    _put(repo, "sub/.env")
    guard = ws.WorkspaceGuard((os.path.realpath(repo),))
    argv = ws.command_argv(
        "make", str(repo), [str(repo)], withheld=[str(repo / "sub")], guard=guard
    )
    assert _shut_paths(argv, env_fence) == []
    assert guard.kept_out == [] and guard.kept_out_note("Permission denied") == ""


def test_too_many_files_to_check_for_env_files_refuse_the_fence(
    fence_ok, repo, monkeypatch
):
    monkeypatch.setattr(ws, "MAX_ENV_SEARCHED", 10)
    for i in range(12):
        _put(repo, f"node_modules/f{i}")
    with pytest.raises(ws.FenceUnavailable, match=r"\.env files"):
        ws.command_argv("make", str(repo), [str(repo)])


def test_an_unlistable_package_folder_is_an_empty_read_only_folder(
    fence_ok, repo, monkeypatch
):
    shut = os.path.join(os.path.realpath(repo), "node_modules", "private")
    os.makedirs(shut)
    _shut(monkeypatch, shut, until_chmod=False)
    guard = ws.WorkspaceGuard((os.path.realpath(repo),))
    argv = ws.command_argv("make", str(repo), [str(repo)], guard=guard)
    assert shut in _emptied(argv)
    assert guard.closed == [shut]
    note = guard.kept_out_note("cat: node_modules/private/x: No such file")
    assert shut in note and ".env" not in note
    assert guard.kept_out_note("make: no rule to make target") == ""


@posix_only
def test_more_env_files_than_the_sandbox_takes_refuse_the_fence(
    env_fence, repo, monkeypatch
):
    _put(repo, *(f"p{i}/.env" for i in range(40)))
    ws.command_argv("make", str(repo), [str(repo)])
    monkeypatch.setattr(ws, "_MAX_ARGS", 150)
    with pytest.raises(ws.FenceUnavailable, match="too many .env"):
        ws.command_argv("make", str(repo), [str(repo)])


@posix_only
def test_gaia_home_in_the_workspace_is_hidden_on_a_first_run(
    env_fence, repo, monkeypatch
):
    home = os.path.join(os.path.realpath(repo), ".state")
    monkeypatch.setenv("GAIA_HOME", home)
    _put(repo, ".env")
    guard = ws.WorkspaceGuard((os.path.realpath(repo),))
    argv = ws.command_argv("make", str(repo), [str(repo)], guard=guard)
    assert home in _emptied(argv)
    assert guard.settle() == ([], None)
    assert os.path.isdir(home)


@real_permissions
def test_a_linked_file_elsewhere_that_cant_be_looked_at_closes_nothing(repo, tmp_path):
    _put(tmp_path, "elsewhere/.env")
    folder = tmp_path / "elsewhere"
    (repo / "settings").symlink_to(folder / ".env")
    (repo / ".env").symlink_to(folder / ".env")
    os.chmod(folder, 0o000)
    try:
        assert _found(repo) == ({}, [])
    finally:
        os.chmod(folder, 0o755)


@posix_only
def test_a_link_no_program_can_follow_closes_nothing(repo):
    (repo / "loop").symlink_to("loop")
    (repo / ".env").symlink_to("loop/x")
    (repo / ".env.long").symlink_to("x" * 300)
    assert _found(repo) == ({}, [])


@posix_only
def test_a_linked_file_with_too_long_a_path_closes_its_folder(repo, monkeypatch):
    _put(repo, "sub/prod.txt")
    (repo / ".env").symlink_to("sub/prod.txt")
    sub = os.path.join(os.path.realpath(repo), "sub")
    guard = ws.WorkspaceGuard((os.path.dirname(sub),))
    lstat = os.lstat

    def too_long(path, **kwargs):
        if path == os.path.join(sub, "prod.txt"):
            raise OSError(errno.ENAMETOOLONG, "File name too long", path)
        return lstat(path, **kwargs)

    monkeypatch.setattr(ws, "_real", lambda path: os.path.join(sub, "prod.txt"))
    monkeypatch.setattr(ws.os, "lstat", too_long)
    assert ws._env_files(guard) == ({}, [sub])


def test_only_the_outermost_folders_are_kept():
    paths = ["/a/b/c", "/a/b", "/a/bc", "/d", "/a/b/c/d", "/d"]
    assert sorted(ws._outermost(paths)) == ["/a/b", "/a/bc", "/d"]


@posix_only
def test_many_hidden_files_are_refused_before_anything_slow(
    fence_ok, repo, monkeypatch
):
    for i in range(20_000):
        (repo / "sub" / f".h{i}").touch()
    monkeypatch.setattr(ws, "_env_files", lambda guard: pytest.fail("searched"))
    started = time.monotonic()
    with pytest.raises(ws.FenceUnavailable, match="too many .env"):
        ws.command_argv("make", str(repo), [str(repo)])
    assert time.monotonic() - started < 30


@posix_only
def test_the_mounts_are_worked_out_once_for_every_repository(
    env_fence, repo, monkeypatch
):
    for i in range(6):
        _put(repo, f"p{i}/.env")
        (repo / f"p{i}" / ".git").mkdir()
    built, looked = [], []
    fence = ws._fence
    monkeypatch.setattr(ws, "_fence", lambda *a: built.append(a) or fence(*a))
    monkeypatch.setattr(ws, "_output_of", lambda *a: looked.append(a) or b"")
    ws.command_argv("make", str(repo), [str(repo)])
    assert len(looked) == 6
    assert len(built) == 2


@posix_only
def test_a_fifo_with_an_env_name_is_kept_out(env_fence, repo):
    os.mkfifo(repo / ".env")
    argv = ws.command_argv("make", str(repo), [str(repo)])
    assert _shut_paths(argv, env_fence) == [
        os.path.join(os.path.realpath(repo), ".env")
    ]


def test_the_command_has_no_capabilities():
    args = ws._namespace_args()
    assert args[args.index("--cap-drop") + 1] == "ALL"


@posix_only
def test_the_shut_file_has_no_permissions_and_is_made_again_when_changed(
    env_fence,
):
    assert ws._shut_file() == env_fence
    assert os.lstat(env_fence).st_mode & 0o777 == 0
    os.chmod(env_fence, 0o644)
    assert ws._shut_file() == env_fence
    assert os.lstat(env_fence).st_mode & 0o777 == 0


@real_permissions
def test_opening_the_shut_file_is_an_error(env_fence):
    with pytest.raises(PermissionError):
        open(ws._shut_file(), encoding="utf-8")


@posix_only
@pytest.mark.parametrize("printed", ["", "open"])
def test_no_run_when_the_sandbox_would_open_the_shut_file(
    fence_ok, repo, set_aside_home, monkeypatch, printed
):
    _put(repo, ".env")
    monkeypatch.setattr(
        ws.subprocess,
        "run",
        lambda argv, **k: subprocess.CompletedProcess(argv, 0, printed, ""),
    )
    with pytest.raises(ws.FenceUnavailable, match=r"\.env files"):
        ws.command_argv("make", str(repo), [str(repo)])


@posix_only
def test_the_shut_file_is_checked_once(fence_ok, set_aside_home, monkeypatch):
    runs = []
    monkeypatch.setattr(
        ws.subprocess,
        "run",
        lambda argv, **k: runs.append(argv)
        or subprocess.CompletedProcess(argv, 0, "shut\n", ""),
    )
    path = ws._shut_file()
    assert ws._shut_file() == path
    assert len(runs) == 1
    assert runs[0][-1] == path
    assert "--cap-drop" in runs[0]


@posix_only
def test_the_note_names_the_files_and_counts_the_rest(env_fence, repo):
    _put(repo, ".env", "sub/deep/er/.env", *(f"node_modules/p{i}/.env" for i in "1234"))
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    assert guard.kept_out_note("Permission denied") == ""
    ws.command_argv("make", str(repo), [str(repo)], guard=guard)
    note = guard.kept_out_note("cat: sub/deep/er/.env: Permission denied")
    assert note.startswith(
        "GAIA keeps .env files out of the workspace sandbox unless they are "
        "checked into git and unchanged, so a command there can't open "
    )
    assert os.path.join(real, ".env") in note
    assert os.path.join(real, "sub", "deep", "er", ".env") in note
    assert note.endswith(" and 1 more.")


@posix_only
@pytest.mark.parametrize(
    ("output", "noted"),
    [
        ("", False),
        ("make: *** [all] Error 1", False),
        ("TypeError: process.env is undefined", False),
        ("cat: .env.example: No such file", False),
        ("read .envrc", False),
        ("PermissionError: [Errno 13] Permission denied", True),
        ("open: operation not permitted", True),
        ("could not load .env.", True),
        ("Error at './sub/.env'", True),
        ("could not load config/prod.txt", True),
        ("could not load .env.prod", True),
    ],
)
def test_the_note_is_only_for_output_that_points_to_a_kept_out_file(
    env_fence, repo, output, noted
):
    _put(repo, ".env", "config/prod.txt")
    (repo / ".env.prod").symlink_to("config/prod.txt")
    guard = ws.WorkspaceGuard((os.path.realpath(repo),))
    ws.command_argv("make", str(repo), [str(repo)], guard=guard)
    assert bool(guard.kept_out_note(output)) is noted


@posix_only
@pytest.mark.parametrize(
    ("command", "output", "noted"),
    [
        ("git add -A", 'error: open(".env"): Permission denied', True),
        ("cd sub && git diff", "fatal: cannot hash .env", True),
        ("git push", "Permission denied (publickey)", False),
        ("cat .env", "cat: .env: Permission denied", False),
        ("cat .gitignore .env", "cat: .env: Permission denied", False),
    ],
)
def test_the_note_says_git_cant_read_a_kept_out_file(
    env_fence, repo, command, output, noted
):
    _put(repo, ".env")
    guard = ws.WorkspaceGuard((os.path.realpath(repo),))
    ws.command_argv(command, str(repo), [str(repo)], guard=guard)
    assert ("`git add`" in guard.kept_out_note(output, command)) is noted


# ── .env files checked into git and unchanged ──────────────────────────────

ENV_TEXT = "KEY=made-up\n"


@pytest.fixture
def git(tmp_path):
    """Runs git in the ``project`` folder, apart from this PC's own settings."""
    top = tmp_path / "project"
    top.mkdir()
    env = {
        "PATH": os.environ["PATH"],
        "HOME": str(tmp_path),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
    }

    def run(*args):
        return subprocess.check_output(
            ["git", *args], cwd=top, env=env, text=True, stderr=subprocess.STDOUT
        ).strip()

    run.top = top
    return run


def _start(git, *names, object_format="sha1"):
    """A repository with *names* committed."""
    git("init", "-q", f"--object-format={object_format}")
    git("config", "user.email", "person@example.invalid")
    git("config", "user.name", "Person")
    _put(git.top, "readme.txt", *names)
    git("add", "-A")
    git("commit", "-q", "-m", "one")
    return os.path.realpath(git.top)


def _closed(top):
    """The kept-out paths under *top*, relative, with git run unfenced."""
    found, _ = _found(top)
    closed, left_open = ws._still_closed(found, (top,), lambda t: [])
    assert set(closed) | set(left_open) == set(found)
    assert not set(closed) & set(left_open)
    return sorted(os.path.relpath(path, top) for path in closed)


@posix_only
@pytest.mark.parametrize("object_format", ["sha1", "sha256"])
def test_an_unchanged_committed_env_file_stays_open(git, object_format):
    names = [".env.test", "sub/.env", "a b/[x]/.env"]
    top = _start(git, *names, object_format=object_format)
    os.chmod(os.path.join(top, "sub", ".env"), 0o755)
    _put(git.top, ".env")
    assert _closed(top) == [".env"]


def _untracked(git):
    _start(git)
    _put(git.top, ".env")


def _ignored(git):
    _start(git)
    (git.top / ".gitignore").write_text(".env\n")
    git("add", "-A")
    git("commit", "-q", "-m", "two")
    _put(git.top, ".env")


def _staged(git):
    _start(git)
    _put(git.top, ".env")
    git("add", ".env")


def _staged_change(git):
    _start(git, ".env")
    (git.top / ".env").write_text("KEY=made-up-too\n")
    git("add", ".env")


def _changed(git):
    _start(git, ".env")
    (git.top / ".env").write_text("KEY=made-up-too\n")


def _hidden_change(git):
    _start(git, ".env")
    git("update-index", "--assume-unchanged", ".env")
    (git.top / ".env").write_text("KEY=made-up-too\n")


def _no_commits(git):
    git("init", "-q")
    _put(git.top, ".env")
    git("add", ".env")


def _no_repository(git):
    _put(git.top, ".env")


def _broken_repository(git):
    _start(git, ".env")
    (git.top / ".git" / "HEAD").write_text("nothing\n")


def _too_large(git):
    _start(git)
    (git.top / ".env").write_text("A" * (ws._MAX_ENV_BYTES + 1))
    git("add", ".env")
    git("commit", "-q", "-m", "two")


def _clean_filter(git):
    _start(git)
    git("config", "filter.swap.clean", "sed s/made-up/stored/")
    (git.top / ".gitattributes").write_text(".env filter=swap\n")
    _put(git.top, ".env")
    git("add", "-A")
    git("commit", "-q", "-m", "two")
    assert git("status", "--porcelain") == ""


def _line_endings(git):
    _start(git)
    git("config", "core.autocrlf", "input")
    (git.top / ".env").write_bytes(b"KEY=made-up\r\n")
    git("add", ".env")
    git("commit", "-q", "-m", "two")


def _link_in_head(git):
    _start(git)
    (git.top / ".env").symlink_to("readme.txt")
    git("add", ".env")
    git("commit", "-q", "-m", "two")
    (git.top / ".env").unlink()
    (git.top / ".env").write_text("readme.txt")


def _other_head(git):
    _start(git, ".env")
    (git.top / ".env").write_text("KEY=made-up-too\n")
    git("commit", "-q", "-am", "two")
    git("update-ref", "HEAD", "HEAD~1")


def _replaced_head(git):
    _start(git, ".env")
    (git.top / ".env").write_text("KEY=made-up-too\n")
    git("commit", "-q", "-am", "two")
    two = git("rev-parse", "HEAD")
    git("update-ref", "HEAD", "HEAD~1")
    git("replace", "HEAD", two)
    assert git("diff", "HEAD", "--", ".env") == ""


@posix_only
@pytest.mark.parametrize(
    "prepare",
    [
        _untracked,
        _ignored,
        _staged,
        _staged_change,
        _changed,
        _hidden_change,
        _no_commits,
        _no_repository,
        _broken_repository,
        _too_large,
        _clean_filter,
        _line_endings,
        _link_in_head,
        _other_head,
        _replaced_head,
    ],
)
def test_any_other_env_file_stays_closed(git, prepare):
    prepare(git)
    assert _closed(os.path.realpath(git.top)) == [".env"]


@posix_only
@pytest.mark.parametrize(
    "failure",
    [
        FileNotFoundError("git"),
        subprocess.TimeoutExpired("git", 1),
    ],
)
def test_env_files_stay_closed_when_git_cant_answer(git, monkeypatch, failure):
    top = _start(git, ".env")

    def fail(*args, **kwargs):
        raise failure

    monkeypatch.setattr(ws, "_output_of", fail)
    assert _closed(top) == [".env"]


@posix_only
def test_only_so_much_of_gits_output_is_read(monkeypatch, tmp_path):
    env = {"PATH": os.environ["PATH"]}
    deadline = time.monotonic() + 30
    say = ["/bin/sh", "-c", "echo made-up"]
    assert ws._output_of(say, str(tmp_path), env, deadline) == b"made-up\n"
    assert (
        ws._output_of([*say[:2], "echo x; exit 1"], str(tmp_path), env, deadline) == b""
    )
    endless = [*say[:2], "while :; do echo made-up; done"]
    assert ws._output_of(endless, str(tmp_path), env, deadline) == b""
    monkeypatch.setattr(ws, "_MAX_GIT_OUTPUT", 4)
    assert ws._output_of(say, str(tmp_path), env, deadline) == b""


@posix_only
@pytest.mark.parametrize("script", ["exec sleep 60", "exec >&-; exec sleep 60"])
def test_git_is_stopped_when_its_time_is_up(tmp_path, script):
    env = {"PATH": os.environ["PATH"]}
    started = time.monotonic()
    with pytest.raises(subprocess.TimeoutExpired):
        ws._output_of(["/bin/sh", "-c", script], str(tmp_path), env, started + 0.5)
    assert time.monotonic() - started < 30


def _fifo_head(folder):
    """A repository in *folder* whose HEAD never finishes opening."""
    _put(folder, ".env")
    for name in ("objects", "refs"):
        (folder / ".git" / name).mkdir(parents=True)
    os.mkfifo(folder / ".git" / "HEAD")


@posix_only
def test_repositories_near_the_top_come_first_and_a_timeout_ends_it(git, monkeypatch):
    top = _start(git, ".env.test")
    _fifo_head(git.top / "a")
    _fifo_head(git.top / "b")
    asked = []
    output_of = ws._output_of
    monkeypatch.setattr(
        ws,
        "_output_of",
        lambda argv, cwd, *rest: asked.append(cwd) or output_of(argv, cwd, *rest),
    )
    assert _closed(top) == ["a/.env", "b/.env"]
    assert asked == [top, os.path.join(top, "a")]


def test_repositories_are_ordered_from_the_top_of_the_workspace():
    roots = ("/w/one", "/deep/er/two")
    tops = ["/elsewhere", "/w/one/a/b", "/deep/er/two/a", "/deep/er/two", "/w"]
    assert [ws._depth(top, roots) for top in tops] == [sys.maxsize, 2, 1, 0, 0]


@posix_only
@pytest.mark.parametrize("change", ["text", "swap", "gone", "touch"])
def test_a_file_left_open_that_changes_before_the_run_refuses_it(
    env_fence, git, monkeypatch, change
):
    top = _start(git, ".env")
    env = git.top / ".env"
    output_of = ws._output_of
    monkeypatch.setattr(
        ws,
        "_output_of",
        lambda argv, *rest: output_of(argv[argv.index("--") + 1 :], *rest),
    )
    fence = ws._fence

    def late(flag, *rest):
        if flag == "--bind":
            if change == "text":
                env.write_text("KEY=made-up-too\n")
            elif change == "swap":
                _put(git.top, "other")
                os.replace(git.top / "other", env)
            elif change == "gone":
                env.unlink()
            else:
                os.utime(env, ns=(1, 1))
        return fence(flag, *rest)

    monkeypatch.setattr(ws, "_fence", late)
    with pytest.raises(ws.FenceUnavailable, match="changed while"):
        ws.command_argv("make", top, [top])


@posix_only
def test_env_files_stay_closed_when_git_names_another_blob(git, monkeypatch):
    top = _start(git, ".env")
    entry = b"100644 blob " + b"0" * 40 + b"\t.env\0"
    monkeypatch.setattr(ws, "_output_of", lambda *a: entry)
    assert _closed(top) == [".env"]


@posix_only
def test_links_and_other_names_follow_the_file(git):
    top = _start(git, ".env.test", ".env.copy")
    (git.top / "settings").symlink_to(".env.test")
    os.link(git.top / ".env.test", git.top / "copy.txt")
    assert _closed(top) == []
    # One name that isn't in git closes every name of the file.
    os.link(git.top / ".env.test", git.top / ".env")
    assert _closed(top) == [".env", ".env.test", "copy.txt"]


@posix_only
def test_git_is_asked_once_for_each_repository(git, monkeypatch):
    top = _start(git, ".env", "sub/.env", "deep/er/.env")
    runs = []
    output_of = ws._output_of
    monkeypatch.setattr(
        ws, "_output_of", lambda argv, *a: runs.append(argv) or output_of(argv, *a)
    )
    assert _closed(top) == []
    assert len(runs) == 1
    for name in (".env", "sub/.env", "deep/er/.env"):
        os.unlink(git.top / name)
    runs.clear()
    assert _closed(top) == []
    assert runs == []


@posix_only
def test_git_ignores_the_callers_own_repository_variables(git, monkeypatch, tmp_path):
    top = _start(git, ".env")
    monkeypatch.setenv("GIT_DIR", str(tmp_path / "nowhere"))
    monkeypatch.setenv("GIT_CONFIG_COUNT", "broken")
    assert _closed(top) == []


@posix_only
@pytest.mark.parametrize("lost_tree", [False, True])
def test_no_program_the_repository_names_is_started(git, tmp_path, lost_tree):
    top = _start(git, ".env")
    tree = git("rev-parse", "HEAD^{tree}")
    marker = tmp_path / "started"
    program = tmp_path / "program"
    program.write_text(f"#!/bin/sh\necho x >> '{marker}'\n")
    program.chmod(0o755)
    hooks = tmp_path / "hooks"
    hooks.mkdir()
    for hook in ("post-index-change", "reference-transaction"):
        (hooks / hook).symlink_to(program)
    for key, value in {
        "core.fsmonitor": program,
        "core.hooksPath": hooks,
        "core.pager": program,
        "pager.ls-tree": "true",
        "core.sshCommand": program,
        "core.alternateRefsCommand": program,
        "alias.ls-tree": f"!{program}",
        "credential.helper": f"!{program}",
        "diff.external": program,
        "filter.x.clean": program,
        "filter.x.process": program,
        "protocol.ext.allow": "always",
        "core.repositoryFormatVersion": "1",
        "extensions.partialClone": "origin",
        "remote.origin.promisor": "true",
        "remote.origin.url": f"ext::{program}",
    }.items():
        git("config", key, str(value))
    (git.top / ".gitattributes").write_text("* filter=x\n")
    if lost_tree:
        os.unlink(git.top / ".git" / "objects" / tree[:2] / tree[2:])
    marker.unlink(missing_ok=True)
    assert _closed(top) == ([".env"] if lost_tree else [])
    assert not marker.exists()


@posix_only
def test_git_looks_from_inside_the_fence_and_only_closed_files_are_mounted(
    env_fence, git, monkeypatch
):
    top = _start(git, ".env.test")
    _put(git.top, ".env")
    runs = []
    output_of = ws._output_of

    def run(argv, *rest):
        runs.append(argv)
        return output_of(argv[argv.index("--") + 1 :], *rest)

    monkeypatch.setattr(ws, "_output_of", run)
    guard = ws.WorkspaceGuard((top,))
    argv = ws.command_argv("make", top, [top], guard=guard)
    closed, opened = os.path.join(top, ".env"), os.path.join(top, ".env.test")
    assert _shut_paths(argv, env_fence) == [closed]
    assert [kept.path for kept in guard.kept_out] == [closed]
    assert len(runs) == 1
    assert runs[0][0] == "/usr/bin/bwrap"
    assert _shut_paths(runs[0], env_fence) == [closed, opened]
    assert _pairs(runs[0], "--bind") == []


@live
def test_live_opening_an_env_file_is_an_error(repo, set_aside_home):
    _put(repo, ".env", ".env.example", "node_modules/pkg/.env", ".env.d/keys")
    (repo / "settings").symlink_to(".env")
    os.link(repo / ".env", repo / "copy.txt")
    for name in (".env", "node_modules/pkg/.env", "settings", "copy.txt"):
        done = _run(f"cat {name}", repo, [repo])
        assert done.returncode != 0, name
        assert "Permission denied" in done.stderr, name
        assert done.stdout == "", name
    done = _run("cat .env.example .env.d/keys", repo, [repo])
    assert done.stdout == "KEY=made-up\n" * 2, done.stderr


@live
def test_live_an_env_file_cannot_be_opened_up_or_moved(repo, set_aside_home):
    _put(repo, "sub/.env", "node_modules/.env")
    done = _run(
        "chmod 644 sub/.env node_modules/.env; mv node_modules/.env x;"
        " unlink node_modules/.env; mv sub moved; cat moved/.env x node_modules/.env",
        repo,
        [repo],
    )
    assert done.returncode != 0
    assert "made-up" not in done.stdout
    assert (repo / "node_modules" / ".env").read_text() == "KEY=made-up\n"


@live
def test_live_an_env_file_the_command_makes_is_its_own_until_it_ends(
    repo, set_aside_home
):
    real = os.path.realpath(repo)
    guard = ws.WorkspaceGuard((real,))
    done = subprocess.run(
        ws.command_argv("echo A=1 > .env && cat .env", real, [real], guard=guard),
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert done.stdout == "A=1\n", done.stderr
    assert guard.settle()[0] == [os.path.join(real, ".env")]


@live
@real_permissions
def test_live_a_folder_shut_by_one_command_is_empty_for_the_next(repo, set_aside_home):
    _put(repo, "sub/.env")
    try:
        assert _run("chmod 600 sub", repo, [repo]).returncode == 0
        done = _run("chmod 700 sub; cat sub/.env", repo, [repo])
    finally:
        os.chmod(repo / "sub", 0o755)
    assert done.returncode != 0
    assert "made-up" not in done.stdout + done.stderr


def _need_unshare(flags, repo):
    done = _run(f"unshare {flags} true", repo, [repo])
    if done.returncode != 0:
        pytest.skip(f"unshare {flags} doesn't work in the sandbox: {done.stderr}")


@live
@real_permissions
def test_live_a_shut_folder_is_empty_in_a_new_user_namespace(repo, set_aside_home):
    _need_unshare("-r", repo)
    _put(repo, "sub/.env")
    try:
        assert _run("chmod 000 sub", repo, [repo]).returncode == 0
        done = _run("unshare -r cat sub/.env", repo, [repo])
    finally:
        os.chmod(repo / "sub", 0o755)
    assert done.returncode != 0
    assert "made-up" not in done.stdout + done.stderr


@live
@pytest.mark.parametrize(
    "script",
    [
        "umount .env; cat .env",
        "umount -l .env; cat .env",
        "mkdir -p other; mount --bind . other; cat other/.env",
        "mkdir -p other; mount --rbind . other; umount other/.env; cat other/.env",
    ],
)
def test_live_an_env_file_stays_shut_in_a_new_mount_namespace(
    repo, set_aside_home, script
):
    _need_unshare("-rm", repo)
    _put(repo, ".env")
    done = _run(f"unshare -rm sh -c 'echo started; {script}'", repo, [repo])
    assert "started" in done.stdout, done.stderr
    assert "made-up" not in done.stdout + done.stderr


@live
def test_live_git_works_beside_an_unchanged_committed_env_file(git, set_aside_home):
    top = _start(git, ".env.test")
    assert _run("cat .env.test", top, [top]).stdout == ENV_TEXT
    for command in (
        "echo b > readme.txt && git status",
        "git diff",
        "git add -A",
        "git commit -q -m two",
        "echo c > readme.txt && git commit -q -am three",
    ):
        done = _run(command, top, [top])
        assert done.returncode == 0, f"{command}: {done.stderr}"
    assert git("log", "--format=%s").split() == ["three", "two", "one"]

    (git.top / ".env.test").write_text("KEY=made-up-too\n")
    guard = ws.WorkspaceGuard((top,))
    command = "cat .env.test; git add -A"
    done = subprocess.run(
        ws.command_argv(command, top, [top], guard=guard),
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert done.returncode != 0
    assert "made-up" not in done.stdout + done.stderr
    note = guard.kept_out_note(done.stdout + done.stderr, command)
    assert os.path.join(top, ".env.test") in note
    assert "`git add`" in note
    done = _run("echo d > readme.txt && git add readme.txt", top, [top])
    assert done.returncode == 0, done.stderr


@pytest.fixture
def outside():
    """A folder outside the workspace that the sandbox doesn't empty."""
    with tempfile.TemporaryDirectory(dir="/var/tmp") as folder:
        yield Path(folder).resolve()


@live
def test_live_a_file_elsewhere_that_an_env_link_leads_to_is_denied(
    repo, set_aside_home, outside
):
    _put(outside, "prod-settings", "plain")
    (repo / ".env").symlink_to(outside / "prod-settings")
    assert _run(f"cat {outside}/plain", repo, [repo]).stdout == ENV_TEXT
    for name in (".env", outside / "prod-settings"):
        done = _run(f"cat {name}", repo, [repo])
        assert done.returncode != 0
        assert "Permission denied" in done.stderr
        assert "made-up" not in done.stdout


@live
@pytest.mark.parametrize("target", ["../package.json", "/proc/1/cwd/.env"])
def test_live_a_link_in_packages_leaves_the_next_command_working(
    repo, set_aside_home, target
):
    _put(repo, "package.json")
    made = _run(
        f"mkdir -p node_modules && ln -s {target} node_modules/.env.x", repo, [repo]
    )
    assert made.returncode == 0, made.stderr
    done = _run("cat package.json", repo, [repo])
    assert done.stdout == ENV_TEXT, done.stderr


@live
def test_live_repositories_that_never_answer_dont_hold_up_the_next_command(
    git, set_aside_home
):
    top = _start(git, ".env.test")
    _fifo_head(git.top / "a")
    _fifo_head(git.top / "b")
    started = time.monotonic()
    done = _run("cat .env.test", top, [top])
    assert time.monotonic() - started < 30
    assert done.stdout == ENV_TEXT, done.stderr
    assert _run("cat a/.env", top, [top]).returncode != 0


@live
def test_live_many_hidden_files_start_or_are_refused_promptly(repo, set_aside_home):
    for i in range(2_500):
        (repo / "sub" / f".h{i}").touch()
    started = time.monotonic()
    done = _run("echo ok", repo, [repo])
    assert done.stdout == "ok\n", done.stderr
    assert time.monotonic() - started < 45
    for i in range(2_500, 20_000):
        (repo / "sub" / f".h{i}").touch()
    started = time.monotonic()
    with pytest.raises(ws.FenceUnavailable, match="too many .env"):
        _run("echo ok", repo, [repo])
    assert time.monotonic() - started < 30


@live
def test_live_a_link_with_an_env_name_to_the_shell_leaves_it_working(
    repo, set_aside_home
):
    made = _run(
        "mkdir -p node_modules && ln -s /bin/sh node_modules/.env.x", repo, [repo]
    )
    assert made.returncode == 0, made.stderr
    done = _run("true", repo, [repo])
    assert done.returncode == 0, done.stderr


@live
@real_permissions
def test_live_a_fifo_with_an_env_name_is_denied_at_once(repo, set_aside_home):
    os.mkfifo(repo / ".env")
    done = _run("cat .env", repo, [repo])
    assert done.returncode != 0
    assert "Permission denied" in done.stderr


@live
def test_live_more_env_files_than_the_sandbox_takes_get_gaias_own_message(
    repo, set_aside_home
):
    _put(repo, *(f"p{i}/.env" for i in range(3100)))
    with pytest.raises(ws.FenceUnavailable, match="too many .env"):
        _run("true", repo, [repo])


@live
def test_live_there_is_no_network_but_loopback(repo):
    done = _run(
        "getent hosts example.com >/dev/null && echo NET || echo NONET;"
        " getent hosts localhost >/dev/null && echo LO",
        repo,
        [repo],
    )
    assert "NONET" in done.stdout
    assert "LO" in done.stdout
