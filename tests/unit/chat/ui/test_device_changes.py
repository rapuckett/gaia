# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""What each paired device changed on the PC, and the prompts sent to it."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import tempfile
import time
import uuid

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from gaia.config import GaiaConfig
from gaia.ui.devices import DEVICE_CHANGES_KEPT
from gaia.ui.devices.access import DeviceAccess
from gaia.ui.devices.changes import record_device_change
from gaia.ui.devices.listener import DeviceGate
from gaia.ui.routers.sessions import (
    _system_emitter,
    emit_device_prompt,
    session_events,
)
from gaia.ui.security import (
    DEVICE_SCOPE_KEY,
    LAN_LISTENER,
    LISTENER_SCOPE_KEY,
    DevicePrincipal,
    ListenerScopeMiddleware,
)
from gaia.ui.server import create_app
from gaia.ui.utils import INDEX_FAILURE_AWAY

from .device_scope import without_lifespan

pytestmark = pytest.mark.allow_network  # TestClient only; nothing leaves the machine

PC = ("127.0.0.1", 50000)
DAY = 86400


class _Clock:
    def __init__(self) -> None:
        self.now = 1_800_000_000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def paired(tmp_path):
    GaiaConfig.save_key("device_pairing", True)
    app = create_app(db_path=":memory:")
    clock = _Clock()
    access = DeviceAccess(app, folder=tmp_path / "devices", clock=clock)
    app.state.devices = access
    tokens = {}
    for name in ("Phone", "Tablet"):
        invite, _ = access.pairing.open()
        device = access.redeem(invite, name, "ios", "192.168.1.20")
        access.allow(device["device_id"])
        tokens[name] = (device["device_id"], device["token"])

    tunnel = app.state.tunnel
    tunnel._url, tunnel._token = "https://fake.ngrok-free.app", str(uuid.uuid4())

    class _Running:
        def poll(self):
            return None

    tunnel._process = _Running()
    listener = ListenerScopeMiddleware(DeviceGate(app, access, allow_loopback=True))
    clients = {
        "pc": TestClient(app, client=PC),
        "tunnel": TestClient(
            app,
            client=PC,
            headers={
                "X-Forwarded-For": "203.0.113.7",
                "Authorization": f"Bearer {tunnel._token}",
            },
        ),
        "phone": TestClient(
            listener,
            client=PC,
            headers={"Authorization": f"Bearer {tokens['Phone'][1]}"},
        ),
    }
    return app, clock, clients, tokens["Phone"][0], tokens["Tablet"][0]


def _as(app, caller, device_id=None):
    """A request from *caller*: the PC, or the allowed device *device_id*."""
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": [],
        "client": PC,
        "app": app,
    }
    if caller in ("device", "pending"):
        scope[LISTENER_SCOPE_KEY] = LAN_LISTENER
        scope[DEVICE_SCOPE_KEY] = DevicePrincipal(device_id, caller == "device")
    elif caller == "tunnel":
        scope["headers"] = [(b"x-forwarded-for", b"203.0.113.7")]
    return Request(scope)


def test_device_reads_only_its_own_changes_and_tunnel_is_refused(paired):
    app, _, clients, phone, tablet = paired
    record_device_change(_as(app, "device", phone), "providerKeySet", provider="X")
    record_device_change(_as(app, "device", tablet), "connectorSetup", connector="Y")
    record_device_change(_as(app, "pc"), "providerKeySet", provider="Z")

    own = clients["phone"].get(f"/api/devices/{phone}/changes")
    assert own.status_code == 200
    assert own.json()["total"] == 1
    assert own.json()["changes"][0]["kind"] == "providerKeySet"
    assert own.json()["changes"][0]["params"] == {"provider": "X"}

    assert clients["phone"].get(f"/api/devices/{tablet}/changes").status_code == 403
    assert clients["tunnel"].get(f"/api/devices/{phone}/changes").status_code == 403

    pc = clients["pc"].get(f"/api/devices/{tablet}/changes").json()
    assert [c["kind"] for c in pc["changes"]] == ["connectorSetup"]
    counts = {
        d["id"]: d["changes_count"]
        for d in clients["pc"].get("/api/devices").json()["devices"]
    }
    assert counts == {phone: 1, tablet: 1}


def test_cap_and_retention_after_removal(paired):
    app, clock, clients, phone, _ = paired
    for i in range(DEVICE_CHANGES_KEPT + 5):
        record_device_change(_as(app, "device", phone), "skillAdded", name=f"s{i}")

    page = clients["pc"].get(f"/api/devices/{phone}/changes?limit=200").json()
    assert page["total"] == DEVICE_CHANGES_KEPT
    assert page["changes"][0]["params"]["name"] == f"s{DEVICE_CHANGES_KEPT + 4}"
    assert page["changes"][-1]["params"]["name"] == "s5"
    assert (
        clients["pc"].get(f"/api/devices/{phone}/changes?limit=201").status_code == 422
    )

    removed = clients["pc"].delete(f"/api/devices/{phone}")
    assert removed.json() == {"changes_count": DEVICE_CHANGES_KEPT}

    clock.now += 89 * DAY
    kept = clients["pc"].get(f"/api/devices/{phone}/changes").json()
    assert kept["total"] == DEVICE_CHANGES_KEPT
    clock.now += 2 * DAY
    assert clients["pc"].get(f"/api/devices/{phone}/changes").json()["total"] == 0


def test_retention_clock_starts_when_the_device_is_unpaired(paired):
    """Not when the list is next read: nobody reads it for 91 days here."""
    app, clock, clients, phone, tablet = paired
    record_device_change(_as(app, "device", phone), "memoryWiped")
    record_device_change(_as(app, "device", tablet), "memoryWiped")
    app.state.devices.revoke(phone)
    clock.now += 91 * DAY
    assert clients["pc"].get(f"/api/devices/{phone}/changes").json()["total"] == 0
    # The tablet idled past 90 days, so its clock only starts now.
    assert clients["pc"].get(f"/api/devices/{tablet}/changes").json()["total"] == 1


def test_a_secret_never_lands_in_a_change_row(paired):
    app, _, _, phone, _ = paired
    key = "fw_live_secret_value"
    for name in ("key", "apiKey", "TOKEN", "client_secret", "passwordHint", "bearer"):
        with pytest.raises(ValueError, match="never a key"):
            record_device_change(
                _as(app, "device", phone), "providerKeySet", **{name: key}
            )
    with pytest.raises(ValueError):
        record_device_change(_as(app, "device", phone), "x", nested={"key": key})
    rows = app.state.db._conn.execute("SELECT * FROM device_changes").fetchall()
    assert rows == []


def test_device_prompt_reaches_only_its_own_device(paired):
    app, _, _, phone, tablet = paired

    async def first_event(request):
        stream = (await session_events(request)).body_iterator
        assert (await stream.__anext__()).startswith(":")
        await emit_device_prompt(tablet, "keyStore", "keyStoreRetry", "waiting")
        await emit_device_prompt(phone, "admin", "gpuMemoryApply", "waiting")
        line = await asyncio.wait_for(stream.__anext__(), 2)
        await stream.aclose()
        return json.loads(line.removeprefix("data: "))

    seen = asyncio.run(first_event(_as(app, "device", phone)))
    assert seen == {
        "type": "device_prompt",
        "device_id": phone,
        "kind": "admin",
        "action": "gpuMemoryApply",
        "state": "waiting",
    }
    assert asyncio.run(first_event(_as(app, "pc")))["device_id"] == tablet
    with pytest.raises(ValueError):
        asyncio.run(emit_device_prompt(phone, "admin", "x", "maybe"))
    for nobody in ("", None):
        with pytest.raises(ValueError):
            asyncio.run(emit_device_prompt(nobody, "admin", "x", "waiting"))


@pytest.mark.parametrize("caller", ["tunnel", "pending"])
def test_device_prompt_never_reaches_the_tunnel_or_a_pending_device(paired, caller):
    app, _, _, phone, _ = paired
    pending = "d0pending"

    async def next_event(request):
        stream = (await session_events(request)).body_iterator
        assert (await stream.__anext__()).startswith(":")
        await emit_device_prompt(pending, "admin", "gpuMemoryApply", "waiting")
        await emit_device_prompt(phone, "admin", "gpuMemoryApply", "waiting")
        await _system_emitter.emit({"type": "set_active_session", "session_id": "s"})
        line = await asyncio.wait_for(stream.__anext__(), 2)
        await stream.aclose()
        return json.loads(line.removeprefix("data: "))

    seen = asyncio.run(next_event(_as(app, caller, pending)))
    assert seen["type"] == "set_active_session"


UI = {"X-Gaia-UI": "1"}


def _kinds(clients, device_id):
    page = clients["pc"].get(f"/api/devices/{device_id}/changes").json()
    return [(c["kind"], c["params"]) for c in page["changes"]]


@contextlib.contextmanager
def _audited():
    from gaia.security import audit_logger

    lines = []

    class _Capture(logging.Handler):
        def emit(self, record):
            lines.append(record.getMessage())

    handler, level = _Capture(), audit_logger.level
    audit_logger.addHandler(handler)
    audit_logger.setLevel(logging.INFO)
    try:
        yield lines
    finally:
        audit_logger.removeHandler(handler)
        audit_logger.setLevel(level)


def test_memory_wipe_is_gated_audited_and_listed(paired, monkeypatch):
    from gaia.ui.routers import memory as memory_router

    _, _, clients, phone, _ = paired
    wiped = []

    class _Store:
        def clear_all(self, *, expected_count=None):
            wiped.append(1)
            return {"knowledge": 1, "tool_history": 0, "conversations": 0}

    monkeypatch.setattr(memory_router, "_get_store", _Store)
    assert clients["tunnel"].delete("/api/memory/all", headers=UI).status_code == 403
    assert wiped == []
    with _audited() as lines:
        assert clients["pc"].delete("/api/memory/all", headers=UI).status_code == 200
        assert clients["phone"].delete("/api/memory/all", headers=UI).status_code == 200
    assert lines == [f"APPROVAL | memory wiped | by device:{phone}"]
    assert _kinds(clients, phone) == [("memoryWiped", {})]


def test_chat_retention_is_gated_and_listed(paired):
    app, _, clients, phone, _ = paired
    db = app.state.db
    old = db.create_session(title="Old chat")["id"]
    db._conn.execute(
        "UPDATE sessions SET updated_at = datetime('now', '-60 days') WHERE id = ?",
        (old,),
    )
    db._conn.commit()
    route = "/api/settings/chat-retention"

    assert clients["tunnel"].put(route, json={"days": 1}, headers=UI).status_code == 403
    assert db.get_session(old) is not None
    assert clients["tunnel"].get(route).json() == {"days": 0}

    resp = clients["phone"].put(route, json={"days": 30}, headers=UI)
    assert resp.json() == {"days": 30, "deleted": 1}
    assert db.get_session(old) is None
    resp = clients["pc"].put(route, json={"days": 0}, headers=UI)
    assert resp.json() == {"days": 0, "deleted": 0}
    assert _kinds(clients, phone) == [
        ("chatRetentionChanged", {"days": 30, "previous_days": 0})
    ]


def test_removing_saved_grants_is_gated_and_listed(paired, tmp_path, monkeypatch):
    from gaia.ui import permissions, saved_grants

    monkeypatch.setenv(saved_grants.STORE_ENV, str(tmp_path / "always_allow.json"))
    permissions.reset_all()
    _, _, clients, phone, _ = paired
    saved_grants.save("run_shell_command", "gh issue list", "gh issue list")
    route = "/api/chat/permissions/saved"

    assert clients["tunnel"].delete(route, headers=UI).status_code == 403
    assert len(saved_grants.saved()) == 1

    resp = clients["phone"].delete(route, headers=UI)
    assert resp.status_code == 200
    assert resp.json() == {"saved": []}
    assert _kinds(clients, phone) == [("savedGrantsRemoved", {"count": 1, "all": True})]
    permissions.reset_all()


def test_memory_prune_is_gated_and_listed(paired, monkeypatch):
    from gaia.ui.routers import memory as memory_router

    _, _, clients, phone, _ = paired
    pruned = []

    class _Store:
        def prune(self, days):
            if days == 8:
                raise RuntimeError("disk full")
            pruned.append(days)
            return {
                "tool_history_deleted": 2,
                "conversations_deleted": 3,
                "knowledge_deleted": 1,
                "conversations_retained": 4,
            }

    monkeypatch.setattr(memory_router, "_get_store", _Store)
    route = "/api/memory/prune"

    assert clients["tunnel"].post(f"{route}?days=7", headers=UI).status_code == 403
    assert pruned == []

    assert clients["phone"].post(f"{route}?days=30", headers=UI).status_code == 200
    assert clients["phone"].post(f"{route}?days=8", headers=UI).status_code == 500
    assert clients["pc"].post(f"{route}?days=90", headers=UI).status_code == 200
    assert pruned == [30, 90]
    assert _kinds(clients, phone) == [("memoryPruned", {"days": 30, "removed": 6})]


def test_connector_removal_is_gated_audited_and_listed(paired, monkeypatch):
    from unittest.mock import AsyncMock

    import gaia.connectors as connections
    from gaia.connectors import grants, store

    _, _, clients, phone, _ = paired
    monkeypatch.setattr(
        "gaia.ui.routers.connectors.disconnect", AsyncMock(return_value=None)
    )
    monkeypatch.setattr(
        connections, "revoke_connection_async", AsyncMock(return_value={})
    )
    monkeypatch.setattr(store, "clear_provider_credentials", lambda provider: None)
    monkeypatch.setattr(grants, "revoke_all_grants_for", lambda provider: None)
    from gaia.connectors.providers import _registry as provider_registry

    # The forwarded route 404s a provider it doesn't know.
    monkeypatch.setitem(provider_registry, "acme", object())
    routes = ("/api/connectors/google", "/v1/connections/acme")
    for route in routes:
        assert clients["tunnel"].delete(route, headers=UI).status_code == 403
    with _audited() as lines:
        for route in routes:
            assert clients["pc"].delete(route, headers=UI).status_code == 204
            # A revoke drops the provider, so the phone's delete needs it back.
            provider_registry["acme"] = object()
            assert clients["phone"].delete(route, headers=UI).status_code == 204
    assert lines == [
        f"APPROVAL | connector google removed | by device:{phone}",
        f"APPROVAL | connector acme removed | by device:{phone}",
    ]
    assert [kind for kind, _ in _kinds(clients, phone)] == ["connectorRemoved"] * 2
    assert {params["connector_id"] for _, params in _kinds(clients, phone)} == {
        "google",
        "acme",
    }


def test_undo_limits_from_a_device_are_audited_listed_and_hide_the_folder(
    paired, monkeypatch
):
    from gaia.agents.base import file_snapshots
    from gaia.home import gaia_home

    _, _, clients, phone, _ = paired
    folder = str(gaia_home() / "snapshots")
    monkeypatch.setattr(
        file_snapshots,
        "usage",
        lambda: {"bytes": 0, "turns": 0, "path": folder},
    )
    monkeypatch.setattr(file_snapshots, "prune", lambda days, size: None)
    body = {"retention_days": 1, "max_mb": 10}
    with _audited() as lines:
        pc = clients["pc"].put("/api/settings/undo", json=body, headers=UI)
        phone_put = clients["phone"].put("/api/settings/undo", json=body, headers=UI)
    assert pc.json()["path"] == folder
    assert clients["pc"].get("/api/settings/undo").json()["path"] == folder
    for resp in (phone_put, clients["phone"].get("/api/settings/undo")):
        assert resp.status_code == 200
        assert resp.json()["path"] == "[GAIA's folder]/snapshots".replace("/", os.sep)
    assert lines == [
        f"APPROVAL | undo history limits set to 1 days and 10 MB | by device:{phone}"
    ]
    assert _kinds(clients, phone) == [("undoLimitsChanged", {"days": 1, "mb": 10})]


def test_spending_and_chat_mode_changes_from_a_device_are_listed(paired):
    app, _, clients, phone, _ = paired
    session_id = app.state.db.create_session(title="Phone chat")["id"]
    for name in ("pc", "phone"):
        client = clients[name]
        # An allowed device may raise or remove the limit, as the PC may.
        for limit in (5.0, 7.5, None):
            resp = client.put(
                "/api/spending/limit", json={"limit_usd": limit}, headers=UI
            )
            assert resp.status_code == 200, resp.text
            assert resp.json()["may_raise"] is True
        resp = client.post("/api/spending/allow-month", headers=UI)
        assert resp.status_code == 200, resp.text
        for mode in ("full_access", "ask"):
            resp = client.put(
                f"/api/chat/permissions/{session_id}", json={"mode": mode}, headers=UI
            )
            assert resp.status_code == 200, resp.text
    assert _kinds(clients, phone) == [
        ("chatPermissionsAsk", {}),
        ("chatPermissionsFull", {}),
        ("spendingAllowedMonth", {}),
        ("spendingLimitCleared", {}),
        ("spendingLimitSet", {"limit": 7.5}),
        ("spendingLimitSet", {"limit": 5.0}),
    ]


def test_a_chat_mode_the_running_agent_misses_is_still_audited_and_listed(paired):
    """The mode is saved before the relayed run is told, so a 502 keeps the record."""
    from gaia.daemon.sidecars.errors import SidecarError
    from gaia.ui import _chat_helpers
    from gaia.ui.sse_handler import SSEOutputHandler

    app, _, clients, phone, _ = paired
    session_id = app.state.db.create_session(title="Phone chat")["id"]

    class _Proxy:
        def set_bypass(self, _session, _enabled):
            raise SidecarError("sidecar at /Users/alice/.gaia is gone")

    handler = SSEOutputHandler()
    handler.active_relay_proxy = _Proxy()
    handler.active_relay_mode_session = "side-1"
    _chat_helpers._active_sse_handlers[session_id] = handler
    try:
        with _audited() as lines:
            resp = clients["phone"].put(
                f"/api/chat/permissions/{session_id}",
                json={"mode": "full_access"},
                headers=UI,
            )
    finally:
        _chat_helpers._active_sse_handlers.pop(session_id, None)
    assert resp.status_code == 502
    assert "alice" not in resp.json()["detail"]
    assert "[a home folder]" in resp.json()["detail"]
    assert lines == [
        f"APPROVAL | chat {session_id} set to full_access | by device:{phone}"
    ]
    assert _kinds(clients, phone) == [("chatPermissionsFull", {})]


def test_memory_wipe_scrub_failure_hides_the_file_path_from_a_device(
    paired, monkeypatch
):
    from gaia.agents.base.memory_store import MemoryScrubError
    from gaia.ui.routers import memory as memory_router

    _, _, clients, _, _ = paired
    raw = "Memory at /Users/someone/.gaia/memory.db was erased, but locked"

    class _Store:
        def clear_all(self, *, expected_count=None):
            raise MemoryScrubError(raw)

    monkeypatch.setattr(memory_router, "_get_store", _Store)
    on_pc = clients["pc"].delete("/api/memory/all", headers=UI)
    on_phone = clients["phone"].delete("/api/memory/all", headers=UI)
    assert on_pc.status_code == on_phone.status_code == 500
    assert on_pc.json()["detail"] == raw
    assert "memory.db" not in on_phone.json()["detail"]
    assert "erase again" in on_phone.json()["detail"]


def test_index_folder_errors_hide_the_raw_exception_from_a_device(paired, monkeypatch):
    from pathlib import Path
    from unittest.mock import patch

    from gaia.ui import session_environment

    monkeypatch.setattr(session_environment, "relayed", lambda _session: False)

    app, _, clients, _, _ = paired
    folder = Path.home() / "indexed"
    folder.mkdir()
    (folder / "notes.md").write_text("# Notes")
    session = clients["pc"].post("/api/sessions", json={"folders": [str(folder)]})
    session_id = session.json()["id"]

    async def broken(_path, **_kwargs):
        raise RuntimeError(f"cannot read {folder}/notes.md")

    body = {"folder_path": str(folder), "recursive": False}
    with patch("gaia.ui.server._index_document", broken):
        # The PC's job runs on in the background, on the client's loop.
        with TestClient(without_lifespan(app), client=PC) as pc:
            on_pc = pc.post("/api/documents/index-folder", json=body).json()
            deadline = time.monotonic() + 30
            while on_pc["state"] == "running":
                assert time.monotonic() < deadline, on_pc
                time.sleep(0.03)
                on_pc = pc.get(f"/api/documents/index-jobs/{on_pc['job_id']}").json()
        on_phone = clients["phone"].post(
            f"/api/documents/index-folder?session_id={session_id}", json=body
        )
    assert on_phone.status_code == 200
    assert on_pc["errors"] == [f"notes.md: cannot read {folder}/notes.md"]
    errors = on_phone.json()["errors"]
    assert len(errors) == 1 and errors[0].startswith("notes.md:")
    assert "cannot read" not in errors[0] and str(folder) not in errors[0]


def test_removing_a_chat_folder_is_audited_and_listed_for_a_device_only(
    paired, monkeypatch
):
    from pathlib import Path

    from gaia.ui import session_environment

    monkeypatch.setattr(session_environment, "relayed", lambda _session: False)

    _, _, clients, phone, _ = paired
    folder = Path(tempfile.mkdtemp(dir=Path.home())) / "taxes"
    folder.mkdir()
    session_id = (
        clients["pc"]
        .post("/api/sessions", json={"folders": [str(folder)]})
        .json()["id"]
    )
    url = f"/api/sessions/{session_id}/environment/folders/remove"

    with _audited() as lines:
        assert clients["pc"].post(url, json={"path": str(folder)}).status_code == 200
    assert lines == [f"APPROVAL | folder {folder} taken from chat {session_id} | by pc"]
    assert _kinds(clients, phone) == []

    with _audited() as lines:
        assert clients["phone"].post(url, json={"path": str(folder)}).status_code == 200
    assert lines == [
        f"APPROVAL | folder {folder} taken from chat {session_id} | by device:{phone}"
    ]
    assert _kinds(clients, phone) == [("folderRemoved", {"folder": "taxes"})]


def _upload_failing_to_index(client, monkeypatch, raw):
    async def broken(*_args, **_kwargs):
        raise RuntimeError(raw)

    monkeypatch.setattr("gaia.ui.server._index_document", broken)
    return client.post(
        "/api/documents/upload", files={"file": ("receipt.txt", b"hello receipt")}
    )


def test_upload_index_failure_shows_the_pc_the_error_and_a_device_the_stand_in(
    paired, monkeypatch, settled_document
):
    _, _, clients, _, _ = paired
    raw = "embedding model failed at /Users/someone/models: status 404"

    on_pc = settled_document(
        clients["pc"], _upload_failing_to_index(clients["pc"], monkeypatch, raw)
    )
    assert on_pc["indexing_status"] == "failed"
    assert raw in on_pc["last_error"]

    upload = _upload_failing_to_index(clients["phone"], monkeypatch, raw)
    on_phone = settled_document(clients["phone"], upload)
    assert on_phone["indexing_status"] == "failed"
    assert on_phone["last_error"] == INDEX_FAILURE_AWAY
    assert "status 404" not in upload.text
    assert "status 404" not in clients["phone"].get("/api/documents").text


def test_chat_index_warning_gives_a_device_the_stand_in_not_the_raw_error():
    from gaia.ui._chat_helpers import _hide_pc_paths

    frame = (
        "data: "
        + json.dumps(
            {
                "type": "status",
                "status": "warning",
                "message": "Failed to index a.pdf: boom at /Users/someone/a.pdf",
                "failed_doc": "a.pdf",
            }
        )
        + "\n\n"
    )
    shown = json.loads(_hide_pc_paths(frame)[len("data: ") :].split("\n\n")[0])
    assert shown["message"] == f"Failed to index a.pdf: {INDEX_FAILURE_AWAY}"


def test_chat_done_event_gives_a_device_index_failures_without_the_raw_error():
    from gaia.ui._chat_helpers import _done_event, _hide_pc_paths

    raw = "cannot read /Users/someone/a.pdf"
    failures = [{"doc": "a.pdf", "error_kind": "encrypted", "error": raw}]
    frame = "data: " + json.dumps(_done_event(1, "ok", False, index_failures=failures))
    shown = json.loads(_hide_pc_paths(frame + "\n\n")[len("data: ") :].split("\n\n")[0])
    assert shown["index_failures"] == [{"doc": "a.pdf", "error_kind": "encrypted"}]
    assert raw in frame


def test_saved_index_failures_keep_the_raw_error_on_the_pc_only(paired):
    app, _, clients, _, _ = paired
    db = app.state.db
    session_id = db.create_session(title="Docs")["id"]
    raw = "embedding model failed at /Users/someone/models: status 404"
    db.add_message(
        session_id,
        "assistant",
        "Here is what I found.",
        index_failures=[
            {"doc": "scan.pdf", "error_kind": "empty", "error": "no text"},
            {"doc": "notes.md", "error_kind": None, "error": raw},
        ],
    )
    # Saved before failures were data: the English line stays in the answer.
    db.add_message(session_id, "assistant", "ok\n\nFailed to index old.pdf: boom")
    url = f"/api/sessions/{session_id}/messages"

    on_pc = clients["pc"].get(url).json()["messages"]
    assert on_pc[0]["content"] == "Here is what I found."
    assert on_pc[0]["index_failures"][1] == {
        "doc": "notes.md",
        "error_kind": None,
        "error": raw,
    }

    on_phone = clients["phone"].get(url).json()["messages"]
    assert [
        (f["doc"], f["error_kind"], f["error"]) for f in on_phone[0]["index_failures"]
    ] == [("scan.pdf", "empty", None), ("notes.md", None, None)]
    assert "status 404" not in json.dumps(on_phone)
    assert on_phone[1]["content"] == "ok\n\nFailed to index old.pdf: boom"
    assert on_phone[1]["index_failures"] is None


def test_saved_indexing_warnings_show_a_device_the_stand_in_label(paired):
    app, _, clients, _, _ = paired
    db = app.state.db
    session_id = db.create_session(title="Docs")["id"]
    failed = "Failed to index a.pdf: boom at /Users/someone/a.pdf"
    errored = "Error indexing b.xlsx: cannot open /Users/someone/b.xlsx"
    # Saved before steps named their document: left as it was.
    old = "Failed to index c.md: old error at /Users/someone/c.md"
    step = {"type": "status", "active": False, "success": False, "timestamp": 0}
    db.add_message(
        session_id,
        "assistant",
        "ok",
        agent_steps=[
            {**step, "id": 1, "label": failed, "failedDoc": "a.pdf"},
            {**step, "id": 2, "label": errored, "failedDoc": "b.xlsx"},
            {**step, "id": 3, "label": old},
        ],
    )
    url = f"/api/sessions/{session_id}/messages"

    on_pc = clients["pc"].get(url).json()["messages"][0]["agent_steps"]
    assert [s["label"] for s in on_pc] == [failed, errored, old]

    on_phone = clients["phone"].get(url).json()["messages"][0]["agent_steps"]
    assert [s["label"] for s in on_phone] == [
        f"Failed to index a.pdf: {INDEX_FAILURE_AWAY}",
        f"Failed to index b.xlsx: {INDEX_FAILURE_AWAY}",
        old,
    ]


def test_library_listing_hides_a_failed_row_reason_from_a_device(paired):
    app, _, clients, _, _ = paired
    raw = "cannot read /Users/someone/Documents/taxes.pdf: boom"
    doc = app.state.db.add_document(
        filename="taxes.pdf",
        filepath="/Users/someone/Documents/taxes.pdf",
        file_hash="h1",
        file_size=1,
        chunk_count=0,
    )
    app.state.db.update_document_status(doc["id"], "failed", last_error=raw)

    on_pc = clients["pc"].get("/api/documents")
    on_phone = clients["phone"].get("/api/documents")
    assert on_pc.status_code == on_phone.status_code == 200
    assert on_pc.json()["documents"][0]["last_error"] == raw
    shown = on_phone.json()["documents"][0]["last_error"]
    assert shown == "could not be indexed; see the PC's server logs"


def test_every_chat_mode_has_a_device_change_kind():
    from gaia.ui import permissions
    from gaia.ui.routers import chat

    assert set(chat._CHAT_MODE_CHANGES) == set(permissions.MODES)


def _pending_client(app):
    """A paired device the PC hasn't allowed yet, on the device listener."""
    access = app.state.devices
    invite, _ = access.pairing.open()
    device = access.redeem(invite, "Watch", "ios", "192.168.1.21")
    listener = ListenerScopeMiddleware(DeviceGate(app, access, allow_loopback=True))
    return TestClient(
        listener, client=PC, headers={"Authorization": f"Bearer {device['token']}"}
    )


@pytest.fixture
def models_folder(tmp_path, monkeypatch):
    """A folder of Lemonade models on the PC; the live server switch is faked."""
    from gaia.llm import models_folder as mf
    from gaia.ui.routers import setup as setup_router

    from ...test_daemon_setup_routes import PLAN

    folder = tmp_path / "Lemonade Models" / "hub"
    (folder / "models--org--name").mkdir(parents=True)
    live = []
    monkeypatch.setattr(mf, "_require_own_server", lambda: None)
    monkeypatch.setattr(mf, "_set_live", live.append)
    monkeypatch.setattr(setup_router, "build_plan", lambda **_: dict(PLAN))
    return folder, live


def test_models_folder_from_a_device_is_checked_audited_and_listed_by_name(
    paired, models_folder
):
    app, _, clients, phone, _ = paired
    folder, live = models_folder

    with _audited() as lines:
        resp = clients["phone"].post(
            "/api/setup/models-folder", json={"path": str(folder.parent)}, headers=UI
        )
        assert resp.status_code == 200, resp.text
        back = clients["phone"].post(
            "/api/setup/models-folder", json={"path": None}, headers=UI
        )
        assert back.status_code == 200, back.text

    assert live == [str(folder.resolve()), "auto"]
    assert _kinds(clients, phone) == [
        ("modelsFolderReset", {}),
        ("modelsFolderSet", {"folder": "hub"}),
    ]
    assert str(folder) not in json.dumps(_kinds(clients, phone))
    assert len(lines) == 2 and all(f"device:{phone}" in line for line in lines)
    assert not any(str(folder.parent) in line for line in lines)


def test_a_devices_models_folder_error_hides_the_pcs_folders(paired, models_folder):
    app, _, clients, phone, _ = paired
    empty = os.path.join(os.path.expanduser("~"), "no-models-here-" + uuid.uuid4().hex)

    resp = clients["phone"].post(
        "/api/setup/models-folder", json={"path": empty}, headers=UI
    )

    assert resp.status_code == 422
    assert os.path.expanduser("~") not in resp.json()["detail"]
    assert _kinds(clients, phone) == []
    pc = clients["pc"].post(
        "/api/setup/models-folder", json={"path": empty}, headers=UI
    )
    assert pc.status_code == 422 and empty in pc.json()["detail"]


@pytest.mark.parametrize("who", ["tunnel", "pending"])
def test_models_folder_stays_refused_to_mobile_access_and_pending_devices(
    paired, models_folder, who
):
    app, _, clients, phone, _ = paired
    folder, live = models_folder
    caller = clients["tunnel"] if who == "tunnel" else _pending_client(app)

    resp = caller.post(
        "/api/setup/models-folder", json={"path": str(folder)}, headers=UI
    )

    assert resp.status_code == 403, resp.text
    assert live == []


def test_spending_raise_and_allowance_stay_refused_to_mobile_access_and_pending(
    paired,
):
    app, _, clients, phone, _ = paired
    for caller in (clients["tunnel"], _pending_client(app)):
        assert caller.put(
            "/api/spending/limit", json={"limit_usd": 5.0}, headers=UI
        ).status_code in (200, 403)
        resp = caller.put("/api/spending/limit", json={"limit_usd": None}, headers=UI)
        assert resp.status_code == 403, resp.text
        resp = caller.post("/api/spending/allow-month", headers=UI)
        assert resp.status_code == 403, resp.text
    assert clients["tunnel"].get("/api/spending").json()["may_raise"] is False
    assert clients["phone"].get("/api/spending").json()["may_raise"] is True
    assert _kinds(clients, phone) == []


def test_model_server_and_download_changes_from_a_device_are_listed(
    paired, monkeypatch
):
    from gaia.ui.models import ModelServerInfo
    from gaia.ui.routers import system

    app, _, clients, phone, _ = paired
    monkeypatch.setattr(
        system,
        "_read_model_server",
        lambda _custom: ModelServerInfo(base_url="http://x", owner="gaia"),
    )

    async def pull_body(_model):
        return {}

    async def no_pull(*_args):
        return None

    monkeypatch.setattr(system, "_pull_body", pull_body)
    monkeypatch.setattr(system, "_stream_lemonade_pull", no_pull)
    for name in ("pc", "phone"):
        client = clients[name]
        for enabled in (True, False):
            resp = client.put(
                "/api/system/model-server/experimental",
                json={"enabled": enabled},
                headers=UI,
            )
            assert resp.status_code == 200, resp.text
        resp = client.put(
            "/api/system/model-server/backend", json={"backend": "auto"}, headers=UI
        )
        assert resp.status_code == 200, resp.text
        resp = client.post(
            "/api/system/download-model",
            json={"model_name": "Qwen3.5-4B-GGUF"},
            headers=UI,
        )
        assert resp.status_code == 202, resp.text
    assert _kinds(clients, phone) == [
        ("modelDownloaded", {"model": "Qwen3.5-4B-GGUF"}),
        ("llamacppBackendChanged", {"backend": "auto"}),
        ("experimentalBackendsOff", {}),
        ("experimentalBackendsOn", {}),
    ]


def test_pc_wide_model_settings_are_closed_to_the_tunnel_and_listed(
    paired, monkeypatch
):
    from fastapi import HTTPException

    from gaia.llm import chat_sampling, context_choice, model_fit
    from gaia.ui.routers import providers

    app, _, clients, phone, _ = paired
    model = "Phone-Test-GGUF"
    monkeypatch.setattr(providers, "_is_cloud", lambda _m: False)
    monkeypatch.setattr(providers, "_read_system_info", lambda: {})
    monkeypatch.setattr(providers, "_read_hardware", lambda: {})
    monkeypatch.setattr(model_fit, "capacity_from_system_info", lambda _info: None)
    monkeypatch.setattr(providers, "_trained_window", lambda _m: None)
    monkeypatch.setattr(context_choice, "save_context_size", lambda *_a, **_k: None)
    monkeypatch.setattr(chat_sampling, "save_chat_choice", lambda *_a, **_k: None)
    monkeypatch.setattr(
        providers, "_thinking_options", lambda _m: (["low", "medium", "high"], True)
    )
    monkeypatch.setattr(providers, "_thinking_view", lambda m, *_a: {"model": m})

    def no_view(_m):
        raise HTTPException(status_code=503, detail="Lemonade isn't answering")

    # The change is listed once saved, even when the view after it can't be read.
    monkeypatch.setattr(providers, "_context_view", no_view)
    calls = [
        ("/api/providers/context-cap", {"max_context_tokens": 32768}),
        ("/api/providers/context-cap", {"max_context_tokens": None}),
        ("/api/providers/local/context", {"model": model, "ctx_size": 65536}),
        ("/api/providers/local/context", {"model": model, "ctx_size": None}),
        ("/api/providers/local/thinking", {"model": model, "level": "high"}),
        ("/api/providers/local/thinking", {"model": model, "level": None}),
        ("/api/settings", {"history_compaction": False}),
        ("/api/settings", {"history_compaction": True}),
    ]
    for path, body in calls:
        assert clients["tunnel"].put(path, json=body, headers=UI).status_code == 403
        for name in ("pc", "phone"):
            resp = clients[name].put(path, json=body, headers=UI)
            assert resp.status_code in (200, 503), (name, path, resp.text)
    shown = providers.display_name(model)
    assert _kinds(clients, phone) == [
        ("historyCompactionOn", {}),
        ("historyCompactionOff", {}),
        ("thinkingLevelDefault", {"model": shown}),
        ("thinkingLevelSet", {"model": shown, "level": "high"}),
        ("contextSizeAutomatic", {"model": shown}),
        ("contextSizeSet", {"model": shown, "size": 65536}),
        ("contextCapRemoved", {}),
        ("contextCapSet", {"size": 32768}),
    ]


def _removed(app):
    rows = app.state.db._conn.execute(
        "SELECT device_id, removed_at FROM device_changes"
    ).fetchall()
    return {row[0]: row[1] for row in rows}


def test_an_unreadable_paired_list_starts_no_retention_clock(paired, tmp_path):
    app, clock, clients, phone, tablet = paired
    record_device_change(_as(app, "device", phone), "pairingClosed")
    record_device_change(_as(app, "device", tablet), "pairingClosed")

    access = app.state.devices
    access._store.close()
    access._store = None
    for extra in ("paired.db-wal", "paired.db-shm"):
        (tmp_path / "devices" / extra).unlink(missing_ok=True)
    (tmp_path / "devices" / "paired.db").write_bytes(b"not a database " * 100)

    assert clients["pc"].get("/api/devices").json() == {"devices": []}
    assert clients["pc"].get(f"/api/devices/{phone}/changes").status_code == 200
    record_device_change(_as(app, "device", phone), "pairingClosed")
    assert _removed(app) == {phone: None, tablet: None}


def test_an_unpaired_device_still_gets_its_retention_clock(paired):
    app, clock, clients, phone, tablet = paired
    record_device_change(_as(app, "device", phone), "pairingClosed")
    record_device_change(_as(app, "device", tablet), "pairingClosed")

    assert app.state.devices._store.revoke(tablet)
    clients["pc"].get("/api/devices")
    assert _removed(app) == {phone: None, tablet: clock.now}


def test_a_folder_granted_before_a_refused_one_is_audited_but_not_listed(
    paired, monkeypatch
):
    from pathlib import Path

    from gaia.ui import session_environment

    monkeypatch.setattr(session_environment, "relayed", lambda _session: False)

    _, _, clients, phone, _ = paired
    parent = Path(tempfile.mkdtemp(dir=Path.home()))
    first, second = parent / "taxes", parent / "photos"
    (first / "old").mkdir(parents=True)
    second.mkdir()
    grant = session_environment.grant_folder

    def refuse_second(db, session_id, path):
        if path == str(second):
            raise session_environment.EnvironmentChangeError("no")
        return grant(db, session_id, path)

    with monkeypatch.context() as patched:
        patched.setattr(session_environment, "grant_folder", refuse_second)
        with _audited() as lines:
            resp = clients["phone"].post(
                "/api/sessions", json={"folders": [str(first), str(second)]}
            )
    assert resp.status_code == 400
    assert [line for line in lines if str(first) in line]
    assert not [line for line in lines if str(second) in line]
    assert _kinds(clients, phone) == []

    # A listed folder is named by where the path leads.
    made = clients["phone"].post(
        "/api/sessions", json={"folders": [str(first / "old" / "..")]}
    )
    assert made.status_code == 200, made.text
    assert _kinds(clients, phone) == [("folderAdded", {"folder": "taxes"})]
