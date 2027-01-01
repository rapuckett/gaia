# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""The list / diff / undo endpoints behind "Undo this turn" (#5225)."""

import pytest
from fastapi.testclient import TestClient

from gaia.agents.base import file_snapshots as fs
from gaia.ui.server import create_app


@pytest.fixture
def home(tmp_path, monkeypatch):
    gaia_home = tmp_path / "gaia-home"
    monkeypatch.setenv("GAIA_HOME", str(gaia_home))
    monkeypatch.setattr("gaia.config.GAIA_CONFIG_FILE", gaia_home / "config.json")
    return gaia_home


@pytest.fixture
def client(home):
    return TestClient(create_app(db_path=":memory:"), client=("127.0.0.1", 50000))


@pytest.fixture
def session_id(client):
    return client.post("/api/sessions", json={}).json()["id"]


def _edit_turn(session_id, target, before, after):
    target.write_bytes(before)
    with fs.recording_turn(session_id) as rec:
        fs.before_change(target, "edit_file")
        target.write_bytes(after)
    rec.link_message(7)
    return rec.turn_id


def test_list_diff_undo_round_trip(client, session_id, tmp_path, home):
    target = tmp_path / "doc.txt"
    turn = _edit_turn(session_id, target, b"old\n", b"new\n")
    assert (home / "snapshots" / session_id / turn).is_dir()

    turns = client.get(f"/api/sessions/{session_id}/changes").json()["turns"]
    assert [(t["turn_id"], t["message_id"]) for t in turns] == [(turn, 7)]
    assert turns[0]["files"][0]["change"] == "edited"

    diff = client.get(f"/api/sessions/{session_id}/changes/{turn}/diff").json()
    assert "-old" in diff["files"][0]["unified"]

    undo = client.post(f"/api/sessions/{session_id}/changes/{turn}/undo", json={})
    assert undo.status_code == 200, undo.text
    assert target.read_bytes() == b"old\n"

    again = client.post(f"/api/sessions/{session_id}/changes/{turn}/undo", json={})
    assert again.status_code == 409
    assert "already undone" in again.json()["detail"]


def test_a_connector_is_named_as_people_know_it(client, session_id):
    with fs.recording_turn(session_id) as rec:
        fs.note_untracked("mcp", "mcp-slack: send_message")
        fs.note_untracked("mcp", "my-server: do_it")
        fs.note_untracked("shell", "git: status")
    rec.link_message(7)
    turn = client.get(f"/api/sessions/{session_id}/changes").json()["turns"][0]
    assert [u["detail"] for u in turn["untracked"]] == [
        "Slack: send_message",
        "my-server: do_it",
        "git: status",
    ]


def test_conflict_is_409_with_the_files_named(client, session_id, tmp_path):
    target = tmp_path / "doc.txt"
    turn = _edit_turn(session_id, target, b"old", b"new")
    target.write_bytes(b"user edit")
    resp = client.post(f"/api/sessions/{session_id}/changes/{turn}/undo", json={})
    assert resp.status_code == 409
    assert resp.json()["detail"]["conflicts"][0]["path"] == str(target)
    assert target.read_bytes() == b"user edit"

    forced = client.post(
        f"/api/sessions/{session_id}/changes/{turn}/undo", json={"force": True}
    )
    assert forced.status_code == 200
    assert target.read_bytes() == b"old"


def test_an_unsafe_record_is_409_with_its_own_status(
    client, session_id, tmp_path, monkeypatch
):
    target = tmp_path / "doc.txt"
    turn = _edit_turn(session_id, target, b"old", b"new")

    def refuse(*args, **kwargs):
        raise fs.UnsafeRecord("Undo won't touch it. Nothing was changed.")

    monkeypatch.setattr(fs, "restore_turn", refuse)
    resp = client.post(f"/api/sessions/{session_id}/changes/{turn}/undo", json={})
    assert resp.status_code == 409
    detail = resp.json()["detail"]
    assert detail["status"] == "undo_unsafe_record"
    assert detail["message"] == "GAIA can't undo this safely, so it changed nothing."
    assert target.read_bytes() == b"new"


def test_a_partial_undo_is_409_with_its_own_status(
    client, session_id, tmp_path, monkeypatch
):
    target = tmp_path / "doc.txt"
    turn = _edit_turn(session_id, target, b"old", b"new")
    other = str(tmp_path / "other.txt")

    def partial(*args, **kwargs):
        raise fs.PartialUndo(
            "Undo failed; some files stayed put back.", [str(target)], [other]
        )

    monkeypatch.setattr(fs, "restore_turn", partial)
    resp = client.post(f"/api/sessions/{session_id}/changes/{turn}/undo", json={})
    assert resp.status_code == 409
    detail = resp.json()["detail"]
    assert detail["status"] == "undo_partial"
    assert (detail["put_back"], detail["total"]) == (1, 2)
    assert detail["not_changed"] == [other]


def test_undo_names_the_deleted_files_it_brought_back(client, session_id, tmp_path):
    kept, gone = tmp_path / "kept.txt", tmp_path / "gone.txt"
    kept.write_bytes(b"old")
    gone.write_bytes(b"deleted")
    with fs.recording_turn(session_id) as rec:
        fs.before_change(kept, "edit_file")
        kept.write_bytes(b"new")
        fs.before_change(gone, "delete_file")
        gone.unlink()
    rec.link_message(7)
    resp = client.post(
        f"/api/sessions/{session_id}/changes/{rec.turn_id}/undo", json={}
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["brought_back"] == [str(gone)]
    assert set(body["restored"]) == {str(kept), str(gone)}
    assert gone.read_bytes() == b"deleted"


def test_unknown_session_and_turn(client, session_id):
    assert client.get("/api/sessions/missing/changes").status_code == 404
    resp = client.get(f"/api/sessions/{session_id}/changes/nope/diff")
    assert resp.status_code == 404


def test_undo_waits_for_a_running_turn(client, session_id, tmp_path):
    import asyncio

    turn = _edit_turn(session_id, tmp_path / "doc.txt", b"a", b"b")
    lock = client.app.state.session_locks.setdefault(session_id, asyncio.Lock())
    lock._locked = True  # held by a running turn
    try:
        resp = client.post(f"/api/sessions/{session_id}/changes/{turn}/undo", json={})
    finally:
        lock._locked = False
    assert resp.status_code == 409
    assert "still working" in resp.json()["detail"]


def test_settings_round_trip_and_prune(client, session_id, tmp_path, home):
    settings = client.get("/api/settings/undo").json()
    assert (settings["retention_days"], settings["max_mb"]) == (7, 500)

    _edit_turn(session_id, tmp_path / "doc.txt", b"a", b"b")
    used = client.get("/api/settings/undo").json()
    assert used["turns"] == 1 and used["used_bytes"] > 0

    resp = client.put("/api/settings/undo", json={"retention_days": 3, "max_mb": 50})
    assert resp.status_code == 200
    assert (resp.json()["retention_days"], resp.json()["max_mb"]) == (3, 50)
    assert '"undo_retention_days": 3' in (home / "config.json").read_text()

    bad = client.put("/api/settings/undo", json={"retention_days": 0, "max_mb": 50})
    assert bad.status_code == 422


def test_deleting_the_chat_removes_its_undo_history(client, session_id, tmp_path, home):
    _edit_turn(session_id, tmp_path / "doc.txt", b"a", b"b")
    assert client.delete(f"/api/sessions/{session_id}").status_code == 200
    assert not (home / "snapshots" / session_id).exists()


def test_whole_chat_total_and_undo_all(client, session_id, tmp_path):
    a, b = tmp_path / "a.txt", tmp_path / "b.txt"
    a.write_bytes(b"a\n")
    with fs.recording_turn(session_id, turn_id="t1") as rec:
        fs.before_change(a, "edit_file")
        a.write_bytes(b"a\nmore\n")
        fs.before_change(b, "write_file")
        b.write_bytes(b"new\n")
    rec.link_message(3)

    total = client.get(f"/api/sessions/{session_id}/changes/total").json()
    assert total["totals"] == {
        "files": 2,
        "additions": 2,
        "deletions": 0,
        "uncounted": 0,
    }

    undo = client.post(f"/api/sessions/{session_id}/changes/undo", json={})
    assert undo.status_code == 200, undo.text
    assert a.read_bytes() == b"a\n" and not b.exists()
    after = client.get(f"/api/sessions/{session_id}/changes/total").json()
    assert after["files"] == []


def test_undo_all_conflict_is_409_and_changes_nothing(client, session_id, tmp_path):
    target = tmp_path / "doc.txt"
    _edit_turn(session_id, target, b"old", b"new")
    target.write_bytes(b"user edit")
    resp = client.post(f"/api/sessions/{session_id}/changes/undo", json={})
    assert resp.status_code == 409
    assert resp.json()["detail"]["conflicts"][0]["path"] == str(target)
    assert target.read_bytes() == b"user edit"


def test_undo_all_refused_while_a_turn_runs(client, session_id, tmp_path):
    import asyncio

    _edit_turn(session_id, tmp_path / "doc.txt", b"old", b"new")
    lock = client.app.state.session_locks.setdefault(session_id, asyncio.Lock())
    lock._locked = True  # held by a running turn
    try:
        resp = client.post(f"/api/sessions/{session_id}/changes/undo", json={})
    finally:
        lock._locked = False
    assert resp.status_code == 409
    assert "still working" in resp.json()["detail"]
    assert (tmp_path / "doc.txt").read_bytes() == b"new"


def test_undo_all_with_nothing_to_undo_is_409(client, session_id):
    resp = client.post(f"/api/sessions/{session_id}/changes/undo", json={})
    assert resp.status_code == 409
    assert "no file changes" in resp.json()["detail"]


# ---------------------------------------------------------------------------
# Undo from a paired device
# ---------------------------------------------------------------------------


class _Devices:
    """The paired-device list :func:`record_device_change` prunes against."""

    def now(self):
        return 1_800_000_000.0

    def paired_ids(self):
        from .device_scope import ALLOWED

        return [ALLOWED.device_id]


@pytest.fixture
def docs(tmp_path, monkeypatch):
    from gaia.ui import chat_folders

    folder = tmp_path / "docs"
    folder.mkdir()
    monkeypatch.setattr(chat_folders, "document_roots", lambda: [folder])
    return folder


@pytest.fixture
def phone(client):
    from .device_scope import ALLOWED, PC, on_listener

    client.app.state.devices = _Devices()
    return TestClient(
        on_listener(client.app, ALLOWED), client=PC, headers={"X-Gaia-UI": "1"}
    )


@pytest.fixture
def audit_lines(home, monkeypatch):
    import logging

    from gaia.security import audit_logger

    lines = []

    class _Keep(logging.Handler):
        def emit(self, record):
            lines.append(record.getMessage())

    handler = _Keep()
    audit_logger.addHandler(handler)
    yield lines
    audit_logger.removeHandler(handler)


def _device_changes(client):
    from .device_scope import ALLOWED

    rows, _ = client.app.state.db.device_changes(ALLOWED.device_id, 20)
    return [(c["kind"], c["params"]) for c in reversed(rows)]


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_a_phone_cannot_undo_files_outside_the_chats_folders(
    client, phone, session_id, docs, tmp_path, scope
):
    inside = docs / "plan.txt"
    outside_dir = tmp_path / "elsewhere"
    outside_dir.mkdir()
    outside = outside_dir / "notes.txt"
    inside.write_bytes(b"old")
    outside.write_bytes(b"old")
    with fs.recording_turn(session_id) as rec:
        for target in (inside, outside):
            fs.before_change(target, "edit_file")
            target.write_bytes(b"new")
    url = f"/api/sessions/{session_id}/changes" + (
        f"/{rec.turn_id}/undo" if scope == "turn" else "/undo"
    )

    resp = phone.post(url, json={})

    assert resp.status_code == 403, resp.text
    detail = resp.json()["detail"]
    assert detail["status"] == "undo_outside_folders"
    assert detail["message"] == (
        "Some of these files are outside this chat's folders, so you can only undo "
        "these changes on your PC."
    )
    assert detail["restored"] == [] and detail["removed"] == []
    assert inside.read_bytes() == b"new" and outside.read_bytes() == b"new"
    assert _device_changes(client) == []


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_a_phone_cannot_undo_over_later_changes(client, phone, session_id, docs, scope):
    target = docs / "plan.txt"
    turn = _edit_turn(session_id, target, b"old", b"new")
    target.write_bytes(b"typed later")
    url = f"/api/sessions/{session_id}/changes" + (
        f"/{turn}/undo" if scope == "turn" else "/undo"
    )

    resp = phone.post(url, json={"force": True})

    assert resp.status_code == 403, resp.text
    detail = resp.json()["detail"]
    assert detail["status"] == "undo_force_on_pc"
    assert detail["message"] == "Undoing over later changes only works on your PC."
    assert target.read_bytes() == b"typed later"


def test_a_phone_undo_is_listed_and_audited(
    client, phone, session_id, docs, audit_lines
):
    from .device_scope import ALLOWED

    target = docs / "plan.txt"
    turn = _edit_turn(session_id, target, b"old", b"new")

    resp = phone.post(f"/api/sessions/{session_id}/changes/{turn}/undo", json={})

    assert resp.status_code == 200, resp.text
    assert target.read_bytes() == b"old"
    assert _device_changes(client) == [
        ("turnUndone", {"files": 1, "session": session_id})
    ]
    assert audit_lines == [
        f"APPROVAL | turn {turn} undone in chat {session_id} "
        f"| by device:{ALLOWED.device_id}"
    ]


def test_a_phone_undo_of_the_whole_chat_is_listed(client, phone, session_id, docs):
    a, b = docs / "a.txt", docs / "b.txt"
    a.write_bytes(b"a")
    with fs.recording_turn(session_id):
        fs.before_change(a, "edit_file")
        a.write_bytes(b"a2")
        fs.before_change(b, "write_file")
        b.write_bytes(b"b")

    resp = phone.post(f"/api/sessions/{session_id}/changes/undo", json={})

    assert resp.status_code == 200, resp.text
    assert a.read_bytes() == b"a" and not b.exists()
    assert _device_changes(client) == [
        ("chatUndone", {"files": 2, "session": session_id})
    ]


def test_the_pc_still_undoes_anywhere_and_over_later_changes(
    client, session_id, docs, tmp_path, audit_lines
):
    outside_dir = tmp_path / "elsewhere"
    outside_dir.mkdir()
    target = outside_dir / "notes.txt"
    turn = _edit_turn(session_id, target, b"old", b"new")
    target.write_bytes(b"typed later")

    resp = client.post(
        f"/api/sessions/{session_id}/changes/{turn}/undo", json={"force": True}
    )

    assert resp.status_code == 200, resp.text
    assert target.read_bytes() == b"old"
    assert resp.json()["restored"] == [str(target)]
    assert audit_lines == []


def test_a_phone_sees_change_paths_without_pc_folders(
    client, phone, session_id, docs, monkeypatch
):
    from gaia.ui.routers import changes

    target = docs / "plan.txt"
    turn = _edit_turn(session_id, target, b"old\n", b"new\n")
    monkeypatch.setattr(
        changes, "hide_pc_folders", lambda text: text.replace(str(docs), "[docs]")
    )

    listed = phone.get(f"/api/sessions/{session_id}/changes").json()
    diff = phone.get(f"/api/sessions/{session_id}/changes/{turn}/diff").json()
    total = phone.get(f"/api/sessions/{session_id}/changes/total").json()

    assert listed["turns"][0]["files"][0]["path"] == "[docs]/plan.txt"
    assert diff["files"][0]["path"] == "[docs]/plan.txt"
    assert total["files"][0]["path"] == "[docs]/plan.txt"
    pc = client.get(f"/api/sessions/{session_id}/changes").json()
    assert pc["turns"][0]["files"][0]["path"] == str(target)


def test_undo_reports_how_many_files_already_matched(client, session_id, tmp_path):
    same, edited = tmp_path / "same.txt", tmp_path / "edited.txt"
    same.write_bytes(b"old")
    edited.write_bytes(b"old")
    with fs.recording_turn(session_id) as rec:
        fs.before_change(same, "edit_file")
        same.write_bytes(b"old")
        fs.before_change(edited, "edit_file")
        edited.write_bytes(b"new")
    rec.link_message(7)
    resp = client.post(
        f"/api/sessions/{session_id}/changes/{rec.turn_id}/undo", json={}
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["unchanged"] == 1
    assert body["restored"] == [str(edited)]
