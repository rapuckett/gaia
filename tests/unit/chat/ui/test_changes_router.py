# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""The list / diff / undo endpoints behind "Undo this turn" (#5225)."""

import hashlib
import json
import unicodedata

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


@pytest.fixture
def home_docs(tmp_path, monkeypatch):
    """The chat's folder, inside a home folder made for the test."""
    from gaia.ui import chat_folders

    person = tmp_path / "person"
    folder = person / "docs"
    folder.mkdir(parents=True)
    monkeypatch.setenv("HOME", str(person))
    monkeypatch.setenv("USERPROFILE", str(person))
    monkeypatch.setattr(chat_folders, "document_roots", lambda: [folder])
    return folder


def _reviewed_turn(session_id, *targets):
    """A turn that found each target changed part-way and read it again."""
    for target in targets:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"original")
    with fs.recording_turn(session_id) as rec:
        for target in targets:
            fs.before_change(target, "edit_file")
            target.write_bytes(b"done")
    rec.link_message(7)
    folder = fs.snapshots_root() / session_id / rec.turn_id
    manifest = json.loads((folder / fs.MANIFEST).read_text(encoding="utf-8"))
    state = ("existed", "before_blob", "before_sha256", "before_size", "mode")
    for i, entry in enumerate(manifest["files"]):
        entry["turn_start"] = {k: entry[k] for k in (*state, "created_dirs")}
        blob = f"{i:04d}.reviewed"
        (folder / "blobs" / blob).write_bytes(b"mine")
        sha = hashlib.sha256(b"mine").hexdigest()
        entry.update(zip(state, (True, blob, sha, 4, None)), created_dirs=[])
    (folder / fs.MANIFEST).write_text(json.dumps(manifest), encoding="utf-8")
    return rec.turn_id


def _undo_url(session_id, turn, scope):
    middle = f"/{turn}" if scope == "turn" else ""
    return f"/api/sessions/{session_id}/changes{middle}/undo"


def _listed_paths(caller, session_id, scope):
    """What *caller* is shown by the list its undo starts from."""
    url = f"/api/sessions/{session_id}/changes"
    if scope == "turn":
        files = caller.get(url).json()["turns"][-1]["files"]
    else:
        files = caller.get(f"{url}/total").json()["files"]
    assert all(f["turn_start"] == "restore" for f in files)
    return [f["path"] for f in files]


UNKNOWN_ORIGINAL = {
    scope: {"status": "undo_unknown_original", "message": message}
    for scope, message in (
        ("turn", "A selected file is not in this turn. Nothing was restored."),
        ("chat", "No separate original for a selected file. Nothing was restored."),
    )
}


@pytest.fixture
def twin_docs(home_docs, tmp_path, monkeypatch):
    """A second folder a paired device is shown by the same path as ``home_docs``."""
    from gaia.ui import chat_folders

    folder = tmp_path / "Person" / "docs"
    if folder.exists():
        pytest.skip("needs a file system that tells upper and lower case apart")
    folder.mkdir(parents=True)
    monkeypatch.setattr(chat_folders, "document_roots", lambda: [home_docs, folder])
    return folder


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_a_phone_picks_an_original_by_the_path_it_was_shown(
    client, phone, session_id, home_docs, tmp_path, scope
):
    picked, other = home_docs / "plan.txt", home_docs / "notes.txt"
    turn = _reviewed_turn(session_id, picked, other)
    shown = _listed_paths(phone, session_id, scope)
    assert shown == [
        "[your home folder]/docs/plan.txt",
        "[your home folder]/docs/notes.txt",
    ]

    resp = phone.post(
        _undo_url(session_id, turn, scope), json={"original_paths": shown[:1]}
    )

    assert resp.status_code == 200, resp.text
    assert picked.read_bytes() == b"original" and other.read_bytes() == b"mine"
    assert resp.json()["restored"] == shown
    kept = f"[GAIA's folder]/snapshots/{session_id}/{turn}/kept"
    assert resp.json()["kept_copies"] == [f"{kept}/plan.txt", f"{kept}/notes.txt"]
    assert str(tmp_path) not in resp.text


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_a_phone_cannot_pick_a_path_it_was_not_shown(
    client, phone, session_id, home_docs, tmp_path, scope
):
    target = home_docs / "plan.txt"
    turn = _reviewed_turn(session_id, target)
    (shown,) = _listed_paths(phone, session_id, scope)
    for path in (
        "[your home folder]/docs/other.txt",
        "[your home folder]/docs/../docs/plan.txt",
        "~/docs/plan.txt",
        str(target),
        "",
    ):
        resp = phone.post(
            _undo_url(session_id, turn, scope), json={"original_paths": [shown, path]}
        )
        assert resp.status_code == 409, resp.text
        assert resp.json()["detail"] == UNKNOWN_ORIGINAL[scope]
        assert target.read_bytes() == b"done"
    assert _device_changes(client) == []


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_a_phone_cannot_pick_between_files_shown_alike(
    phone, session_id, home_docs, twin_docs, scope
):
    one, two = home_docs / "plan.txt", twin_docs / "plan.txt"
    turn = _reviewed_turn(session_id, one, two)
    shown = _listed_paths(phone, session_id, scope)
    assert shown == ["[your home folder]/docs/plan.txt"] * 2
    url = _undo_url(session_id, turn, scope)

    resp = phone.post(url, json={"original_paths": shown[:1]})

    assert resp.status_code == 409, resp.text
    assert resp.json()["detail"] == UNKNOWN_ORIGINAL[scope]
    assert one.read_bytes() == b"done" and two.read_bytes() == b"done"

    assert phone.post(url, json={}).status_code == 200
    assert one.read_bytes() == b"mine" and two.read_bytes() == b"mine"


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_a_recorded_file_the_list_leaves_out_still_counts_as_alike(
    phone, session_id, home_docs, twin_docs, home, scope
):
    listed, unlisted = home_docs / "plan.txt", twin_docs / "plan.txt"
    turn = _reviewed_turn(session_id, listed, unlisted)
    record = home / "snapshots" / session_id / turn / fs.MANIFEST
    manifest = json.loads(record.read_text(encoding="utf-8"))
    entry = manifest["files"][1]
    entry.update(entry.pop("turn_start"))
    entry["after_sha256"] = entry["before_sha256"]
    record.write_text(json.dumps(manifest), encoding="utf-8")
    shown = _listed_paths(phone, session_id, scope)
    assert shown == ["[your home folder]/docs/plan.txt"]

    resp = phone.post(
        _undo_url(session_id, turn, scope), json={"original_paths": shown}
    )

    assert resp.status_code == 409, resp.text
    assert resp.json()["detail"] == UNKNOWN_ORIGINAL[scope]
    assert listed.read_bytes() == b"done" and unlisted.read_bytes() == b"done"


def test_a_look_alike_added_after_the_list_was_read_stops_undo_all(
    phone, session_id, home_docs, twin_docs
):
    listed, added = home_docs / "plan.txt", twin_docs / "plan.txt"
    turn = _reviewed_turn(session_id, listed)
    shown = _listed_paths(phone, session_id, "chat")
    _reviewed_turn(session_id, added)

    resp = phone.post(
        _undo_url(session_id, turn, "chat"), json={"original_paths": shown}
    )

    assert resp.status_code == 409, resp.text
    assert resp.json()["detail"] == UNKNOWN_ORIGINAL["chat"]
    assert listed.read_bytes() == b"done" and added.read_bytes() == b"done"


def test_a_look_alike_in_place_of_the_listed_file_keeps_its_other_version(
    client, phone, session_id, home_docs, twin_docs, home
):
    listed, instead = home_docs / "plan.txt", twin_docs / "plan.txt"
    turn = _reviewed_turn(session_id, listed)
    shown = _listed_paths(phone, session_id, "chat")
    assert client.post(_undo_url(session_id, turn, "turn"), json={}).status_code == 200
    later = _reviewed_turn(session_id, instead)

    resp = phone.post(
        _undo_url(session_id, later, "chat"), json={"original_paths": shown}
    )

    assert resp.status_code == 200, resp.text
    assert listed.read_bytes() == b"mine" and instead.read_bytes() == b"original"
    kept = home / "snapshots" / session_id / later / "kept" / "plan.txt"
    assert kept.read_bytes() == b"mine"


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_a_shown_path_must_match_letter_for_letter(phone, session_id, home_docs, scope):
    target = home_docs / "R\u00e9sum\u00e9.txt"
    turn = _reviewed_turn(session_id, target)
    (shown,) = _listed_paths(phone, session_id, scope)
    for path in (
        shown.lower(),
        shown.upper(),
        unicodedata.normalize("NFD", shown),
        shown.replace("/", "\\"),
        f"{shown} ",
        f"{shown}\u200b",
    ):
        assert path != shown
        resp = phone.post(
            _undo_url(session_id, turn, scope), json={"original_paths": [path]}
        )
        assert resp.status_code == 409, resp.text
        assert resp.json()["detail"] == UNKNOWN_ORIGINAL[scope]
    assert target.read_bytes() == b"done"


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_a_choice_with_nothing_left_to_undo_says_so(
    client, phone, session_id, home_docs, scope
):
    target = home_docs / "plan.txt"
    turn = _reviewed_turn(session_id, target)
    (shown,) = _listed_paths(phone, session_id, scope)
    url = _undo_url(session_id, turn, scope)
    assert client.post(url, json={}).status_code == 200

    for caller, path in ((phone, shown), (client, str(target))):
        resp = caller.post(url, json={"original_paths": [path]})
        assert resp.status_code == 409, resp.text
        expected = (
            "This turn was already undone at "
            if scope == "turn"
            else "This chat has no file changes left to undo."
        )
        assert resp.json()["detail"].startswith(expected)
    assert target.read_bytes() == b"mine"


def test_a_phone_picks_only_from_the_turn_it_undoes(
    client, phone, session_id, home_docs
):
    first, second = home_docs / "first.txt", home_docs / "second.txt"
    _reviewed_turn(session_id, first)
    turn = _reviewed_turn(session_id, second)

    resp = phone.post(
        _undo_url(session_id, turn, "turn"),
        json={"original_paths": ["[your home folder]/docs/first.txt"]},
    )

    assert resp.status_code == 409, resp.text
    assert resp.json()["detail"] == UNKNOWN_ORIGINAL["turn"]
    assert first.read_bytes() == b"done" and second.read_bytes() == b"done"


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_the_other_refusals_come_before_an_original_is_looked_up(
    client, phone, session_id, home_docs, tmp_path, monkeypatch, scope
):
    from gaia.ui import artifacts

    inside, outside = home_docs / "plan.txt", tmp_path / "person" / "private.txt"
    turn = _reviewed_turn(session_id, inside, outside)
    url = _undo_url(session_id, turn, scope)
    unknown = {"original_paths": ["[your home folder]/docs/other.txt"]}

    forced = phone.post(url, json={**unknown, "force": True})
    assert forced.json()["detail"]["status"] == "undo_force_on_pc"
    shown = _listed_paths(phone, session_id, scope)
    for picked in (unknown, {"original_paths": shown}):
        resp = phone.post(url, json=picked)
        assert resp.status_code == 403, resp.text
        assert resp.json()["detail"]["status"] == "undo_outside_folders"
    assert inside.read_bytes() == b"done" and outside.read_bytes() == b"done"

    own = _reviewed_turn(session_id, inside)
    monkeypatch.setattr(artifacts, "user_edits_during", lambda *_: [str(inside)])
    resp = phone.post(_undo_url(session_id, own, "turn"), json=unknown)
    assert resp.status_code == 409, resp.text
    assert resp.json()["detail"]["status"] == "conflict"


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_the_pc_picks_originals_by_their_recorded_paths(
    client, session_id, home_docs, home, scope
):
    target = home_docs / "plan.txt"
    turn = _reviewed_turn(session_id, target)
    url = _undo_url(session_id, turn, scope)
    assert _listed_paths(client, session_id, scope) == [str(target)]

    short = client.post(
        url, json={"original_paths": ["[your home folder]/docs/plan.txt"]}
    )
    assert short.status_code == 409 and target.read_bytes() == b"done"
    assert short.json()["detail"] == UNKNOWN_ORIGINAL[scope]

    resp = client.post(url, json={"original_paths": [str(target)]})
    assert resp.status_code == 200, resp.text
    assert target.read_bytes() == b"original"
    kept = home / "snapshots" / session_id / turn / "kept" / "plan.txt"
    assert resp.json()["kept_copies"] == [str(kept)]


@pytest.mark.parametrize("scope", ["turn", "chat"])
def test_undo_errors_name_folders_the_same_way_for_each_client(
    client, phone, session_id, home_docs, home, monkeypatch, scope
):
    from gaia.ui import artifacts

    target = home_docs / "plan.txt"
    turn = _reviewed_turn(session_id, target)
    url = _undo_url(session_id, turn, scope)

    def unreadable(*_):
        raise OSError(f"Cannot open {home_docs}/edits.json")

    monkeypatch.setattr(artifacts, "user_edits_during", unreadable)
    lead = "Could not read which files you edited during this chat: Cannot open"
    for caller, folder in ((phone, "[your home folder]/docs"), (client, home_docs)):
        resp = caller.post(url, json={})
        assert resp.status_code == 500, resp.text
        assert resp.json()["detail"] == f"{lead} {folder}/edits.json"

    record = f"snapshots/{session_id}/{turn}/{fs.MANIFEST}"
    (home / record).write_text("{", encoding="utf-8")
    for caller, folder in ((phone, "[GAIA's folder]"), (client, home)):
        resp = caller.post(url, json={})
        assert resp.status_code == 409, resp.text
        assert resp.json()["detail"].startswith(f"Cannot read {folder}/{record}: ")
    assert target.read_bytes() == b"done"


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
