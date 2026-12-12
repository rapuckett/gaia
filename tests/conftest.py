# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""
Pytest configuration file for GAIA test suite.

This file (conftest.py) is a special pytest file that provides:
- Shared fixtures available to ALL tests in the test suite
- Custom pytest command-line options
- Test session configuration

See: https://docs.pytest.org/en/stable/reference/fixtures.html#conftest-py-sharing-fixtures-across-multiple-files

Current fixtures:
- _block_real_browser_launch: Session-autouse guard so no test can open a real browser
- _block_real_screen_capture: Session-autouse guard so no test can grab the real screen
- api_server: Function-scoped fixture that starts GAIA API server for integration tests
- api_client: HTTP client (requests.Session) configured for API testing
- lemonade_available: Session-scoped fixture checking if Lemonade server is running
- require_lemonade: Fixture that skips tests if Lemonade is not available
- in_memory_keyring: Session-autouse fixture installing an in-memory keyring backend
  for the whole suite, and refusing calls to the platform backend it replaces
- ui_api_client: Function-scoped TestClient against gaia.ui.server.create_app()
- mock_lemonade_client: Shared mock for LemonadeClient (requires pytest-mock)
- reload_module: importlib.reload a module for one test, restoring its originals after

Current options:
- --hybrid: Run tests with hybrid configuration (cloud + local models)

To add new fixtures for other test suites, define them in this file and they'll
be automatically available to all test files.
"""

import functools
import importlib
import os
import re
import subprocess
import sys
import tempfile
import time
import webbrowser
from pathlib import Path

import pytest
import requests

# ── Agent UI request guard (gaia.ui.security) ───────────────────────────────
# The backend rejects a request whose ``Host`` is a name it does not know, so
# that a page on ``attacker.example`` cannot rebind DNS to loopback and drive
# it. Starlette's TestClient sends ``Host: testserver``, so name it here once
# rather than rewriting every TestClient's ``base_url``. The guard's own tests
# exercise the rejection path directly and do not rely on this.
os.environ.setdefault("GAIA_UI_ALLOWED_HOSTS", "testserver")

# Every Agent UI request needs the API token. Point the suite at its own token
# file so no test reads or creates the developer's real one.
_UI_TOKEN_FILE = Path(tempfile.mkdtemp(prefix="gaia-ui-token-")) / "agent-ui-token"
_UI_TOKEN_FILE.write_text("test-agent-ui-token", encoding="utf-8")
os.environ.setdefault("GAIA_UI_TOKEN_FILE", str(_UI_TOKEN_FILE))

# Child processes cannot inherit ``keyring.set_keyring()``. The session fixture
# sets this so a CLI or daemon spawned by a test resolves keyring's no-op store
# instead of the developer's credential manager.
_TEST_KEYRING_BACKEND = "keyring.backends.null.Keyring"
_DISABLED_KEYRING_MODULES = frozenset(
    {"keyring.backends.null", "keyring.backends.fail"}
)

_BROWSER_LAUNCHERS = ("open", "open_new", "open_new_tab")


@pytest.fixture(scope="session", autouse=True)
def _block_real_browser_launch():
    """Make it impossible for the suite to open the developer's real browser.

    A per-test ``monkeypatch.setattr("webbrowser.open", ...)`` is not enough:
    ``connectors.flow.start_authorization`` launches the browser from a
    fire-and-forget ``asyncio.ensure_future`` task that resolves
    ``webbrowser.open`` when it runs, which can be after the patch was torn
    down. Session scope means the restored value is always this stub, so the
    race can only ever reach a no-op.
    """
    saved = {name: getattr(webbrowser, name) for name in _BROWSER_LAUNCHERS}

    def _blocked(url, *_args, **_kwargs):
        raise RuntimeError(
            f"A test tried to open a real browser at {url!r}. Patch the "
            "launcher in the test (monkeypatch.setattr('webbrowser.open', ...)) "
            "or stub the code path that calls it."
        )

    for name in _BROWSER_LAUNCHERS:
        setattr(webbrowser, name, _blocked)
    yield
    for name, original in saved.items():
        setattr(webbrowser, name, original)


@pytest.fixture(scope="session", autouse=True)
def _block_real_screen_capture():
    """No test may grab the real screen: it prompts for screen recording on macOS."""
    saved = []

    def _blocked(*_args, **_kwargs):
        raise RuntimeError(
            "tests must not capture the real screen; stub it like "
            "tests/unit/test_screenshot_tools.py"
        )

    for module_name, attr in (("PIL.ImageGrab", "grab"), ("mss", "mss")):
        try:
            module = importlib.import_module(module_name)
        except ImportError:
            continue
        saved.append((module, attr, getattr(module, attr)))
        setattr(module, attr, _blocked)
    yield
    for module, attr, original in saved:
        setattr(module, attr, original)


def pytest_configure(config):
    config.addinivalue_line(
        "markers",
        "real_free_memory: read this machine's free memory instead of a fixed "
        "64 GB machine (its dependencies must be mocked)",
    )


@pytest.fixture(autouse=True)
def _fixed_machine_memory(request, monkeypatch):
    """Judge every load and preload as on a roomy 64 GB machine.

    Window sizes, load refusals and the Agent UI's startup preload follow the
    memory free on the machine running the test; without this the suite would
    pass on a workstation and fail on a 16 GB CI runner. Opt out with
    ``@pytest.mark.real_free_memory``.
    """
    from gaia.llm import lemonade_client, model_fit

    monkeypatch.setattr(lemonade_client, "_FITTED_CTX_CACHE", {})
    monkeypatch.setattr(lemonade_client, "_KEPT_RESIDENT_KEYS", set())
    monkeypatch.setattr(lemonade_client, "_SYSTEM_INFO_CACHE", {})
    monkeypatch.setattr(lemonade_client, "_CAPACITY_CACHE", {})
    if request.node.get_closest_marker("real_free_memory"):
        return
    monkeypatch.setattr(
        model_fit,
        "read_os_memory",
        lambda: model_fit.OsMemory(ram_total_gb=64.0, ram_available_gb=48.0),
    )
    monkeypatch.setattr(model_fit, "ram_total_gb", lambda: 64.0)
    monkeypatch.setattr(
        lemonade_client, "_free_memory_snapshot", lambda url: (None, {})
    )


# Log handlers installed while a test module is imported, by module. The
# per-test guard below cannot see these: they exist before any test starts.
_collection_handler_baseline = None
_collection_leaks = []


def _gaia_log_handlers():
    import logging

    return [
        h
        for name in (None, "gaia")
        for h in logging.getLogger(name).handlers
        if not type(h).__module__.startswith("_pytest")
    ]


def pytest_collectstart(collector):
    global _collection_handler_baseline
    if _collection_handler_baseline is None:
        _collection_handler_baseline = _gaia_log_handlers()


def pytest_collectreport(report):
    if _collection_handler_baseline is None or not report.nodeid.endswith(".py"):
        return
    for handler in _gaia_log_handlers():
        if not any(handler is h for h in _collection_handler_baseline):
            _collection_handler_baseline.append(handler)
            _collection_leaks.append((report.nodeid, handler))


def pytest_collection_finish(session):
    if not _collection_leaks:
        return
    found = "; ".join(
        f"{nodeid}: {type(h).__name__}(stream={getattr(h, 'stream', None)!r})"
        for nodeid, h in _collection_leaks
    )
    pytest.exit(
        "log handler installed at import or collection time by: "
        f"{found}. It outlives the module and prints into later tests' "
        "capsys/capfd; install logging in a fixture and remove it afterward "
        "(see tests/unit/test_gaia_home_isolation.py).",
        returncode=pytest.ExitCode.INTERNAL_ERROR,
    )


@pytest.fixture
def restore_gaia_logging():
    """Undo ``gaia.logger.configure()`` after a test that runs a CLI entry point.

    Entry points install GAIA's stderr and file handlers on the root logger;
    left in place they print into later tests' capsys/capfd captures.
    """
    import logging

    from gaia import logger as gaia_logger

    root = logging.getLogger()
    handlers = list(root.handlers)
    manager = gaia_logger.log_manager
    yield
    for handler in list(root.handlers):
        if not any(handler is h for h in handlers):
            root.removeHandler(handler)
            handler.close()
    gaia_logger.log_manager = manager


@pytest.fixture(autouse=True)
def _no_leaked_log_handlers(request):
    """Fail a test that leaves a log handler on the root or ``gaia`` logger.

    GAIA's console handler writes to whatever ``sys.stderr`` is at each record,
    so one that outlives its test prints into the next test's capsys/capfd
    capture. Handlers are compared by identity against the pre-test snapshot;
    a leftover is removed so the next test starts clean.
    """
    import logging

    from gaia import logger as gaia_logger

    loggers = (logging.getLogger(), logging.getLogger("gaia"))
    before = [list(lg.handlers) for lg in loggers]
    manager = gaia_logger.log_manager
    yield
    leaked = []
    for lg, kept in zip(loggers, before):
        for handler in list(lg.handlers):
            if not any(handler is h for h in kept):
                lg.removeHandler(handler)
                leaked.append((lg.name, handler))
    if leaked:
        # configure() is a no-op while a manager is set; without this a later
        # test would find a manager whose handlers were just removed.
        gaia_logger.log_manager = manager
        found = ", ".join(
            f"{name}: {type(h).__name__}(stream={getattr(h, 'stream', None)!r})"
            for name, h in leaked
        )
        pytest.fail(
            f"{request.node.nodeid} leaked log handler(s): {found}. Remove them "
            "in the test or its fixture so later tests' capsys/capfd stay clean.",
            pytrace=False,
        )


@pytest.fixture(autouse=True)
def _reset_model_broker_state():
    """Isolate the model-slot broker's process-global state between tests (#2248).

    ``broker_client`` deliberately keeps process-global state: an entry point
    calls ``enable_broker_discovery()`` once and it stays on for the life of the
    process, and a discovered daemon's address is cached so later loads do not
    re-probe. Correct in production — but in a test session it leaks: any test
    that runs ``cli.main()`` flips discovery on for every test that follows, and
    those then attach to whatever daemon happens to be running on the developer's
    machine. That makes unrelated specs pass in CI and fail on a dev box.

    Resetting per test keeps the suite hermetic and machine-independent.
    """
    try:
        from gaia.daemon import broker_client
    except ImportError:
        yield
        return

    def _reset():
        broker_client._discovery_enabled = False
        broker_client._attached = None
        broker_client._broker_unsupported = False
        broker_client._held.set(None)

    _reset()
    yield
    _reset()


@pytest.fixture(autouse=True)
def _isolate_ui_model_record(tmp_path, monkeypatch):
    """Keep the Agent UI's record of the models it loaded out of the real home.

    Every chat pre-flight or Settings load that succeeds records its model in
    ``<GAIA home>/ui/loaded_models.json``; many tests run one with a mocked
    client, and would otherwise write that record into the developer's GAIA.
    """
    try:
        from gaia.ui import _chat_helpers
    except ImportError:
        return
    record = tmp_path / "ui-loaded-models.json"
    monkeypatch.setattr(_chat_helpers, "_owned_models_path", lambda: record)
    monkeypatch.setattr(_chat_helpers, "_models_loaded_here", None)


@pytest.fixture(scope="session")
def _hub_installer_active_env_root(tmp_path_factory):
    return tmp_path_factory.mktemp("hub-installer-active-env")


@pytest.fixture(autouse=True)
def _isolate_hub_installer_active_env_pth(_hub_installer_active_env_root, monkeypatch):
    """Redirect ``gaia.hub.installer``'s active-environment ``.pth`` target (#2358).

    ``installer.install()``/``uninstall()`` write/remove an absolute
    site-packages path in a ``.pth`` file under the ACTIVE interpreter's own
    site-packages by default (``_default_active_env_site_packages()``) so a
    hub-installed wheel agent stays importable by a later, unrelated process
    using the same interpreter/venv -- not just the one that ran the install.
    Every test in ``test_hub_installer.py`` (and anywhere else that calls
    ``install()``) builds a wheel-shaped manifest by default, so without this
    guard EVERY such test would write into the REAL dev/CI venv's
    site-packages, accumulating stale entries across every test run. This
    autouse fixture makes that impossible: each test gets its own isolated,
    throwaway target unless it explicitly overrides ``active_env_site_packages=``
    for a test that needs to prove the real mechanism (e.g. a dedicated
    throwaway venv in an integration test).
    """
    try:
        from gaia.hub import installer as hub_installer
    except ImportError:
        yield
        return
    # Made on first use, and not via a numbered mktemp: that lists the whole
    # basetemp, so one per test made the suite's run time quadratic.
    made = []

    def _fake_site_packages():
        if not made:
            made.append(Path(tempfile.mkdtemp(dir=_hub_installer_active_env_root)))
        return made[0]

    monkeypatch.setattr(
        hub_installer,
        "_default_active_env_site_packages",
        _fake_site_packages,
    )
    yield


def pytest_addoption(parser):
    parser.addoption(
        "--hybrid",
        action="store_true",
        default=False,
        help="Run with hybrid configuration (default: False)",
    )


# =============================================================================
# LEMONADE SERVER FIXTURES
# =============================================================================


@pytest.fixture(scope="session")
def lemonade_available():
    """
    Check if Lemonade server is available and healthy.

    This is a session-scoped fixture that checks once at the start of the
    test session whether the configured Lemonade server is responding.

    Returns:
        bool: True if Lemonade server is available and responding to health checks
    """
    # Authenticated servers 401 an unauthenticated probe, which reads as "not
    # running" and silently skips every integration test that asks for one.
    from gaia.llm.lemonade_client import (
        _get_lemonade_config,
        lemonade_auth_headers,
        resolve_lemonade_api_key,
    )

    try:
        response = requests.get(
            f"{_get_lemonade_config()[2].rstrip('/')}/health",
            timeout=5,
            headers=lemonade_auth_headers(resolve_lemonade_api_key()),
        )
        if response.status_code in (401, 403):
            pytest.fail(
                "Lemonade is reachable but rejected authentication. Configure "
                "LEMONADE_API_KEY for the server selected by LEMONADE_BASE_URL."
            )
        return response.status_code == 200
    except (requests.RequestException, requests.ConnectionError):
        return False


@pytest.fixture
def require_lemonade(lemonade_available):
    """
    Skip test if Lemonade server is not available.

    Use this fixture in integration tests that require actual LLM responses.

    Example:
        def test_chat_completion(self, require_lemonade, api_server, api_client):
            # This test will be skipped if Lemonade is not running
            ...
    """
    if not lemonade_available:
        pytest.skip("Lemonade server not available - skipping integration test")


@pytest.fixture
def mock_lemonade_client(mocker):
    """Shared mock for LemonadeClient — avoids duplicating patch targets across test files."""
    return mocker.patch("gaia.llm.lemonade_client.LemonadeClient")


@pytest.fixture
def reload_module():
    """Reload a module for this test only, then put its original objects back.

    A reload re-executes the module into the same namespace, so its classes and
    constants are replaced by new objects while every ``from mod import X`` made
    earlier keeps the old ones; ``except mod.SomeError`` then stops matching on
    later tests in the worker. Reloading again does not help, since it mints a
    third set, so teardown restores the saved namespace instead.
    """
    saved = {}

    def _reload(module):
        if module.__name__ not in saved:
            saved[module.__name__] = (module, dict(module.__dict__))
        return importlib.reload(module)

    yield _reload

    for name, (module, namespace) in saved.items():
        module.__dict__.clear()
        module.__dict__.update(namespace)
        sys.modules[name] = module
        parent_name, _, attr = name.rpartition(".")
        parent = sys.modules.get(parent_name)
        if parent is not None:
            setattr(parent, attr, module)


@pytest.fixture(scope="function")
def api_server():
    """
    Start GAIA API server for each test.

    This fixture:
    1. Checks if API server is already running
    2. Starts server if not running
    3. Waits for server to be ready
    4. Cleans up after each test completes

    Returns:
        str: Base URL of the API server (http://localhost:8080)
    """
    api_url = "http://localhost:8080"
    server_process = None

    # Check if server is already running
    try:
        response = requests.get(f"{api_url}/health", timeout=2)
        if response.status_code == 200:
            print(f"API server already running at {api_url}")
            yield api_url
            return
    except (requests.RequestException, requests.ConnectionError):
        pass  # Server not running, will start it

    # Start API server with --no-lemonade-check to allow tests to run
    # even when Lemonade server is not available. Integration tests that
    # need actual LLM responses should use the require_lemonade fixture.
    print("Starting GAIA API server (with --no-lemonade-check)...")
    try:
        server_process = subprocess.Popen(
            ["gaia", "api", "start", "--no-lemonade-check"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
    except FileNotFoundError:
        pytest.skip("GAIA CLI not found. Install with: pip install -e .")

    # Wait for server to be ready (30 second timeout)
    start_time = time.time()
    timeout = 30
    server_ready = False

    while time.time() - start_time < timeout:
        try:
            response = requests.get(f"{api_url}/health", timeout=2)
            if response.status_code == 200:
                health_data = response.json()
                print(f"API server ready: {health_data}")
                server_ready = True
                break
        except (requests.RequestException, requests.ConnectionError):
            pass  # Server not ready yet

        # Check if process crashed
        if server_process and server_process.poll() is not None:
            stdout, stderr = server_process.communicate()
            pytest.skip(
                f"API server process terminated unexpectedly.\n"
                f"STDOUT: {stdout}\nSTDERR: {stderr}"
            )

        time.sleep(1)

    if not server_ready:
        if server_process:
            server_process.terminate()
            server_process.wait(timeout=5)
        pytest.skip(f"API server not ready after {timeout} seconds")

    # Yield to tests
    yield api_url

    # Cleanup - kill processes on port 8080 directly
    print("Stopping GAIA API server...")

    import platform

    system = platform.system()

    try:
        if system == "Windows":
            # Windows: Find and kill processes on port 8080
            result = subprocess.run(
                ["netstat", "-ano"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )

            pids = set()
            for line in result.stdout.splitlines():
                if ":8080" in line and "LISTENING" in line:
                    parts = line.split()
                    if parts and parts[-1].isdigit():
                        pids.add(parts[-1])

            if pids:
                for pid in pids:
                    try:
                        subprocess.run(
                            ["taskkill", "/F", "/PID", pid],
                            capture_output=True,
                            timeout=5,
                            check=False,
                        )
                        print(f"Killed PID {pid}")
                    except Exception as e:
                        print(f"Failed to kill PID {pid}: {e}")
                print("✅ API server stopped")
            else:
                print("ℹ️ No server found on port 8080")
        else:
            # Linux/Mac: Use lsof to find and kill processes
            result = subprocess.run(
                ["lsof", "-ti", ":8080"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )

            pids = result.stdout.strip().split("\n")
            pids = [pid for pid in pids if pid]

            if pids:
                for pid in pids:
                    try:
                        import os
                        import signal

                        os.kill(int(pid), signal.SIGKILL)
                        print(f"Killed PID {pid}")
                    except Exception as e:
                        print(f"Failed to kill PID {pid}: {e}")
                print("✅ API server stopped")
            else:
                print("ℹ️ No server found on port 8080")
    except Exception as e:
        print(f"Warning during cleanup: {e}")

    # Also terminate our subprocess if we started it
    if server_process:
        try:
            server_process.kill()
            server_process.wait(timeout=2)
            print(f"Server process {server_process.pid} killed")
        except Exception as e:
            print(f"Warning: Failed to kill server process: {e}")


@pytest.fixture
def api_client(api_server):
    """
    HTTP client for API testing.

    Args:
        api_server: Session-scoped API server fixture

    Returns:
        requests.Session: Configured session for API requests
    """
    session = requests.Session()
    session.headers.update(
        {"Content-Type": "application/json", "Accept": "application/json"}
    )
    yield session
    session.close()


# =============================================================================
# KEYRING FIXTURES (issues #915 and #8848)
# =============================================================================


def _guard_keyring_backend(backend):
    """Make every password method on *backend* fail, and return a restore hook.

    Replacing the active backend keeps ordinary calls away from the OS store.
    This wrapper covers code that kept a reference to this already-resolved
    backend instance and calls it directly. It cannot guard a new instance
    constructed after the fixture ran. The original methods are kept so the
    fixture can hand the unmodified backend back at session teardown.
    """
    name = type(backend).__name__

    def _refuse(operation, *_args, **_kwargs):
        pytest.fail(
            f"A test reached the real OS keyring ({name}.{operation}). The "
            "suite installs an in-memory backend for every test; patch "
            "keyring.get_keyring() in a test that needs a different backend.",
            pytrace=False,
        )

    originals = {}
    for operation in (
        "get_password",
        "set_password",
        "delete_password",
        "get_credential",
    ):
        if hasattr(backend, operation):
            originals[operation] = getattr(backend, operation)
            setattr(backend, operation, functools.partial(_refuse, operation))

    def _restore():
        for operation, original in originals.items():
            setattr(backend, operation, original)

    return backend, _restore


def _make_in_memory_keyring():
    """
    Build an in-memory keyring backend used by connections tests.

    Imported lazily so that ``import tests.conftest`` does not require keyring
    to be installed (e.g. for tests that don't need it).

    Avoids the production SecretService / Keychain / DPAPI dependency in CI
    while preserving the real keyring API contract:

    - get_password() returns None for missing entries
    - set_password() overwrites in place (atomic at the backend level — see
      A5 in the plan: this is what the single-blob store relies on)
    - delete_password() raises PasswordDeleteError for missing entries
    """
    import keyring.backend
    import keyring.errors

    class _InMemoryKeyring(keyring.backend.KeyringBackend):
        # Highest priority — keyring picks the backend with the largest
        # ``priority`` value, so this guarantees the test fixture wins over
        # any production backend that happens to be installed.
        priority = 99

        def __init__(self):
            self._store: dict[tuple[str, str], str] = {}

        def get_password(self, service, username):
            return self._store.get((service, username))

        def set_password(self, service, username, password):
            self._store[(service, username)] = password

        def delete_password(self, service, username):
            try:
                del self._store[(service, username)]
            except KeyError as e:
                raise keyring.errors.PasswordDeleteError(
                    f"No password for {service}:{username}"
                ) from e

    return _InMemoryKeyring()


@pytest.fixture(scope="session", autouse=True)
def in_memory_keyring():
    """
    Install an in-memory keyring backend for the whole test session.

    Autouse from the root conftest, so no test reads the developer's credential
    store, on Linux CI (no SecretService and a plaintext fallback), macOS
    Keychain or Windows Credential Manager. The autouse fixture in
    tests/unit/connectors/conftest.py clears the backing dict between connector
    tests so state does not leak.

    The platform backend resolved before the switch is wrapped to fail loudly,
    so a test that kept a reference to it cannot bypass the fixture. Its methods
    are restored when the session ends. Child processes inherit
    ``PYTHON_KEYRING_BACKEND`` pointing at keyring's null backend, since
    ``set_keyring`` is process-local.

    Yields:
        _InMemoryKeyring: the active backend (already installed via keyring.set_keyring)
    """
    import keyring

    previous = keyring.get_keyring()
    restore_previous = None
    if type(previous).__module__ not in _DISABLED_KEYRING_MODULES:
        previous, restore_previous = _guard_keyring_backend(previous)
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("PYTHON_KEYRING_BACKEND", _TEST_KEYRING_BACKEND)
        backend = _make_in_memory_keyring()
        keyring.set_keyring(backend)
        try:
            yield backend
        finally:
            try:
                keyring.set_keyring(previous)
            finally:
                if restore_previous is not None:
                    restore_previous()


_REAL_KEYCHAIN_ENV = "GAIA_TEST_REAL_KEYCHAIN"
_real_keychain_allowed = False
_current_test = ["<no test running>"]


def _keychain_refusal(what: str) -> AssertionError:
    return AssertionError(
        f"{_current_test[0]} reached the real OS keychain ({what}). Use the "
        "in-memory keyring (tests/conftest.py) or fake GAIA's credential store. "
        "A test that truly needs the real store takes @pytest.mark.real_keychain "
        f"and runs with {_REAL_KEYCHAIN_ENV}=1."
    )


_KEYCHAIN_SUBCOMMAND = re.compile(r"\b(generic|internet)-password\b")
_SECURITY_THEN_PASSWORD = re.compile(r"\bsecurity\b.*-password\b", re.DOTALL)


def _is_security_keychain_call(args, shell) -> bool:
    """True when Popen args run the macOS `security` password subcommands."""
    import shlex

    if isinstance(args, (bytes, bytearray)):
        args = args.decode(errors="replace")
    if isinstance(args, str):
        raw = [args]
    elif isinstance(args, (list, tuple)):
        raw = [
            os.fsdecode(x) if isinstance(x, (bytes, os.PathLike)) else str(x)
            for x in args
        ]
    else:
        raw = [os.fsdecode(args)] if isinstance(args, os.PathLike) else []
    if not raw:
        return False
    try:
        if isinstance(args, str) or shell:
            tokens = shlex.split(raw[0]) + raw[1:]
        else:
            tokens = raw
    except ValueError:
        return bool(_SECURITY_THEN_PASSWORD.search(" ".join(raw)))
    i = 0
    while i < len(tokens) and (
        os.path.basename(tokens[i]) == "env"
        or tokens[i].startswith("-")
        or re.match(r"[A-Za-z_][A-Za-z0-9_]*=", tokens[i])
    ):
        i += 1
    if i >= len(tokens) or os.path.basename(tokens[i]) != "security":
        return False
    return any(_KEYCHAIN_SUBCOMMAND.search(t) for t in tokens[i + 1 :])


def _install_keychain_guards():
    """Make every real OS keyring backend and the macOS `security` CLI raise."""
    import subprocess

    patched = []
    for mod_name, cls_name in (
        ("keyring.backends.macOS", "Keyring"),
        ("keyring.backends.SecretService", "Keyring"),
        ("keyring.backends.Windows", "WinVaultKeyring"),
        ("keyring.backends.kwallet", "DBusKeyring"),
        ("keyring.backends.kwallet", "DBusKeyringKWallet4"),
    ):
        try:
            cls = getattr(importlib.import_module(mod_name), cls_name, None)
        except (
            Exception
        ):  # pylint: disable=broad-except  # backend needs an OS lib this host lacks
            continue
        if cls is None:
            continue
        for meth in ("get_password", "set_password", "delete_password"):
            original = cls.__dict__.get(meth)
            if original is None:
                continue

            def _make(orig, label):
                def _guarded(self, *args, **kwargs):
                    if _real_keychain_allowed:
                        return orig(self, *args, **kwargs)
                    raise _keychain_refusal(label)

                return _guarded

            setattr(cls, meth, _make(original, f"{mod_name}.{cls_name}.{meth}"))
            patched.append((cls, meth, original))

    real_popen_init = subprocess.Popen.__init__

    def _guarded_popen_init(self, args, *a, **kw):
        if not _real_keychain_allowed and _is_security_keychain_call(
            args, kw.get("shell", False)
        ):
            raise _keychain_refusal("the macOS `security` CLI")
        return real_popen_init(self, args, *a, **kw)

    subprocess.Popen.__init__ = _guarded_popen_init

    def _undo():
        subprocess.Popen.__init__ = real_popen_init
        for cls, meth, original in patched:
            setattr(cls, meth, original)

    return _undo


@pytest.fixture(scope="session", autouse=True)
def _keychain_guard_session(in_memory_keyring):
    """Install the in-memory keyring for the whole run and refuse any real OS store."""
    import keyring

    keyring.set_keyring(in_memory_keyring)
    undo = _install_keychain_guards()
    try:
        yield
    finally:
        undo()


@pytest.fixture(autouse=True)
def _keychain_guard_per_test(request, in_memory_keyring, _keychain_guard_session):
    """Start each test with the in-memory keyring installed and empty."""
    import keyring

    global _real_keychain_allowed  # pylint: disable=global-statement
    marked = request.node.get_closest_marker("real_keychain") is not None
    if marked and os.environ.get(_REAL_KEYCHAIN_ENV) != "1":
        pytest.skip(f"real_keychain test: set {_REAL_KEYCHAIN_ENV}=1 to run")
    _current_test[0] = request.node.nodeid
    _real_keychain_allowed = marked
    if not marked:
        keyring.set_keyring(in_memory_keyring)
    in_memory_keyring._store.clear()
    try:
        yield
    finally:
        _real_keychain_allowed = False
        in_memory_keyring._store.clear()


@pytest.fixture(scope="session", autouse=True)
def _testclient_sends_ui_header():
    """Make every ``TestClient`` carry ``X-Gaia-UI``, as real clients do.

    A client of the Agent UI app also carries its API token, as the desktop
    app and scripts do; a test of the refusal pops ``authorization``.

    ``gaia.ui.security.UIRequestGuardMiddleware`` refuses mutating
    ``/api``/``/v1`` requests without it. Over a hundred call sites across
    ~40 modules build their own ``TestClient``, so defaulting the header
    here keeps the guard from turning all of them into header plumbing.

    Tests that assert the guard *rejects* an unheadered request opt out by
    popping the default — see ``ui_api_client`` below. A future negative
    test that forgets fails loudly on its own 403 assertion rather than
    passing for the wrong reason.
    """
    try:
        from starlette.testclient import TestClient
    except ImportError:
        yield
        return

    original_init = TestClient.__init__

    def _init_with_ui_header(self, *args, **kwargs):
        original_init(self, *args, **kwargs)
        self.headers.setdefault("x-gaia-ui", "1")
        app = args[0] if args else kwargs.get("app")
        token = getattr(getattr(app, "state", None), "ui_api_token", None)
        if isinstance(token, str):
            self.headers.setdefault("authorization", f"Bearer {token}")

    TestClient.__init__ = _init_with_ui_header
    try:
        yield
    finally:
        TestClient.__init__ = original_init


@pytest.fixture
def ui_api_client():
    """
    TestClient bound to the in-process gaia.ui.server FastAPI app.

    Use this — NOT the api_client fixture above — for any test that hits a
    /api/* route on the AgentUI server (port 4200 in production). api_client
    targets the OpenAI-compatible server at port 8080 and will silently 404
    on UI-server routes (see plan amendment A12).

    Skips the test if the [ui] extras are not installed.

    Deliberately carries no ``X-Gaia-UI`` default: the connectors and
    agents suites use this client to assert that an unheadered mutating
    request is refused, so a per-call header is how a test here opts *in*.
    It connects from loopback, as the desktop app does, so the PC-only
    routes answer it.
    """
    try:
        from starlette.testclient import TestClient

        from gaia.ui.server import create_app
    except ImportError as e:
        pytest.skip(f"gaia.ui not importable (install with `[ui]` extras): {e}")

    app = create_app()
    with TestClient(app, client=("127.0.0.1", 50000)) as client:
        client.headers.pop("x-gaia-ui", None)
        yield client
