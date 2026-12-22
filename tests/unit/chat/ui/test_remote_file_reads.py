# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""Away from the PC, file reads stay inside one chat's folders, or the PC
picker's home folder for an allowed device, and never reach a secret.

Mobile access and pending devices name the chat they read for. Previews,
images, folder listings and searches then see only what that chat may touch;
an allowed paired device browses them home-wide, as the PC's folder picker
does. Documents added by path stay inside the chat for every device. Each sees as its session panel lists it, GAIA's secret-file
policy still refuses keys and ``.env`` files inside it, and a preview is
capped. A library document opens only for a chat it is attached to or whose
folders hold it, and one holding credentials is never served away from the
PC. The PC's own reads are unchanged.
"""

from __future__ import annotations

import hashlib
import os
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from gaia import security as gaia_security
from gaia.ui import server as server_mod
from gaia.ui.routers.files import REMOTE_PREVIEW_MAX_LINES
from gaia.ui.server import create_app

from .device_scope import ALLOWED, PC, PENDING, on_listener, without_lifespan

pytestmark = pytest.mark.allow_network  # TestClient only; nothing leaves the machine

TUNNEL = {"X-Forwarded-For": "203.0.113.7"}
UI = {"X-Gaia-UI": "1"}


@pytest.fixture
def home(mock_home, monkeypatch):
    # The home folder is never a chat's working folder, so no default scope.
    monkeypatch.chdir(mock_home)
    ssh = mock_home / ".ssh"
    ssh.mkdir()
    (ssh / "id_ed25519").write_text("-----BEGIN OPENSSH PRIVATE KEY-----\n")
    (ssh / "config").write_text("Host build\n  IdentityFile ~/.ssh/id_ed25519\n")
    docker = mock_home / ".docker"
    docker.mkdir()
    (docker / "config.json").write_text('{"auths": {"ghcr.io": "registry-secret"}}')
    monkeypatch.setattr(gaia_security, "SECRET_DIRECTORIES", {str(ssh), str(docker)})
    project = mock_home / "project"
    project.mkdir()
    (project / "notes.md").write_text("\n".join(f"line {i}" for i in range(300)))
    (project / ".env").write_text("TOKEN=project-secret\n")
    (project / "id_rsa").write_text("-----BEGIN RSA PRIVATE KEY-----\n")
    (project / "chart.png").write_bytes(b"\x89PNG\r\n\x1a\n")
    (project / "credentials.json").write_text('{"token": "project-secret"}')
    (mock_home / "elsewhere.md").write_text("not this chat's\n")
    return mock_home


@pytest.fixture
def indexed(monkeypatch):
    """The files the library indexed; each yields one chunk."""
    seen = []

    async def index(path, display_name=None, **_):
        seen.append(display_name or path.name)
        return 1

    monkeypatch.setattr(server_mod, "_index_document", index)
    return seen


@pytest.fixture
def app(home, indexed):
    return create_app(db_path=":memory:")


@pytest.fixture
def chat(app, home):
    db = app.state.db
    session = db.create_session(title="Phone chat")
    db.set_session_environment(
        session["id"], folders=[str(home / "project")], withheld=[], internet_off=False
    )
    return session["id"]


@pytest.fixture
def device(app):
    return TestClient(on_listener(app, ALLOWED), client=PC)


@pytest.fixture
def pending(app):
    return TestClient(on_listener(app, PENDING), client=PC)


@pytest.fixture
def wide(app, home):
    """A chat that somehow holds the whole home folder."""
    db = app.state.db
    session_id = db.create_session(title="Whole home")["id"]
    db.set_session_environment(
        session_id, folders=[str(home)], withheld=[], internet_off=False
    )
    return session_id


@pytest.mark.parametrize("caller", ["pending", "tunnel"])
@pytest.mark.parametrize(
    "route, target, chat_name",
    [
        ("/api/files/preview", ".ssh/id_ed25519", "chat"),
        ("/api/files/preview", ".ssh/config", "wide"),
        ("/api/files/preview", "project/.env", "wide"),
        ("/api/files/preview", "elsewhere.md", "chat"),
        ("/api/files/preview", "project/notes.md", None),
        ("/api/files/browse", ".", "chat"),
    ],
    ids=[
        "ssh-key-preview",
        "credential-folder-in-scope",
        "dotenv-in-scope",
        "outside-the-chat",
        "preview-names-no-chat",
        "browse-above-the-chat",
    ],
)
def test_remote_reads_refused(
    app, pending, chat, wide, home, caller, route, target, chat_name
):
    client = (
        pending if caller == "pending" else TestClient(app, client=PC, headers=TUNNEL)
    )
    params = {"path": str(home / target)} if target else {}
    if chat_name:
        params["session_id"] = {"chat": chat, "wide": wide}[chat_name]
    resp = client.get(route, params=params)
    assert resp.status_code == 403
    assert "PRIVATE KEY" not in resp.text and "project-secret" not in resp.text


def test_remote_refusals_carry_a_code_and_the_file_name(pending, chat, home):
    outside = pending.get(
        "/api/files/preview",
        params={"path": str(home / "elsewhere.md"), "session_id": chat},
    )
    assert outside.status_code == 403
    detail = outside.json()["detail"]
    assert detail["code"] == "not_in_chat_folders"
    assert detail["name"] == "elsewhere.md"
    assert "elsewhere.md isn't in this chat's folders" in detail["message"]


def test_search_away_from_the_pc_stays_in_the_chat_and_skips_secrets(
    pending, chat, wide, home
):
    device = pending
    refused = device.get(
        "/api/files/search",
        params={"query": "id_", "folder": str(home / ".ssh"), "session_id": chat},
    )
    assert refused.status_code == 403
    assert device.get("/api/files/search", params={"query": "notes"}).status_code == 403

    found = device.get(
        "/api/files/search", params={"query": ".md", "session_id": chat}
    ).json()
    names = {r["name"] for r in found["results"]}
    assert "notes.md" in names and "elsewhere.md" not in names

    everywhere = device.get(
        "/api/files/search", params={"query": "id_", "session_id": wide}
    ).json()
    assert not {r["name"] for r in everywhere["results"]} & {"id_rsa", "id_ed25519"}


def test_allowed_reads_and_the_line_cap(app, pending, chat, home):
    device = pending
    notes = {"path": str(home / "project" / "notes.md"), "lines": 200}
    remote = device.get("/api/files/preview", params={**notes, "session_id": chat})
    assert remote.status_code == 200
    assert len(remote.json()["preview_lines"]) == REMOTE_PREVIEW_MAX_LINES
    listing = device.get(
        "/api/files/browse",
        params={"path": str(home / "project"), "session_id": chat},
    ).json()
    assert listing["parent_path"] is None
    assert {"notes.md", "chart.png"} <= {e["name"] for e in listing["entries"]}
    assert not {".env", "id_rsa"} & {e["name"] for e in listing["entries"]}
    started = device.get("/api/files/browse", params={"session_id": chat}).json()
    assert started["current_path"] == started["quick_links"][0]["path"]

    pc = TestClient(app, client=PC)
    assert (
        len(pc.get("/api/files/preview", params=notes).json()["preview_lines"]) == 200
    )
    outside = pc.get("/api/files/preview", params={"path": str(home / "elsewhere.md")})
    assert outside.status_code == 200


def _caller(app, device, caller):
    if caller == "device":
        return device
    return TestClient(app, client=PC, headers=TUNNEL)


def _pc_folder_job(app, body: dict) -> dict:
    """Add a folder from the PC and wait for its job; the job runs on the client's loop."""
    with TestClient(without_lifespan(app), client=PC) as pc:
        resp = pc.post("/api/documents/index-folder", json=body, headers=UI)
        assert resp.status_code == 200, resp.text
        job = resp.json()
        deadline = time.monotonic() + 30
        while job["state"] == "running":
            assert time.monotonic() < deadline, job
            time.sleep(0.03)
            job = pc.get(f"/api/documents/index-jobs/{job['job_id']}").json()
    return job


@pytest.mark.parametrize("caller", ["device", "tunnel"])
@pytest.mark.parametrize(
    "route, target, chat_name",
    [
        ("upload-path", ".docker/config.json", "wide"),
        ("upload-path", "project/credentials.json", "chat"),
        ("upload-path", "elsewhere.md", "chat"),
        ("upload-path", "project/notes.md", None),
        ("index-folder", ".docker", "wide"),
        ("index-folder", "project", None),
    ],
    ids=[
        "credential-folder-in-scope",
        "credential-name-in-the-chat",
        "outside-the-chat",
        "upload-names-no-chat",
        "index-credential-folder",
        "index-names-no-chat",
    ],
)
def test_remote_document_adds_refused(
    app, device, chat, wide, home, indexed, caller, route, target, chat_name
):
    client = _caller(app, device, caller)
    body = (
        {"filepath": str(home / target)}
        if route == "upload-path"
        else {"folder_path": str(home / target)}
    )
    params = (
        {"session_id": {"chat": chat, "wide": wide}[chat_name]} if chat_name else {}
    )
    resp = client.post(f"/api/documents/{route}", json=body, params=params, headers=UI)
    assert resp.status_code == 403
    assert indexed == [] and app.state.db.list_documents() == []


def test_remote_folder_index_skips_secrets(device, chat, home, indexed):
    resp = device.post(
        "/api/documents/index-folder",
        json={"folder_path": str(home / "project")},
        params={"session_id": chat},
        headers=UI,
    )
    assert resp.status_code == 200
    names = {d["filename"] for d in resp.json()["documents"]}
    assert "notes.md" in names and "credentials.json" not in names
    assert "notes.md" in indexed and "credentials.json" not in indexed


def test_remote_folder_index_skips_items_outside_the_chat(
    device, chat, home, indexed, monkeypatch
):
    # A walk that reached through a linked folder, as a swap mid-walk would.
    project = home / "project"
    (project / "linked").symlink_to(home)
    real_rglob = Path.rglob

    def rglob(self, pattern):
        yield from real_rglob(self, pattern)
        if self == project:
            yield project / "linked" / "elsewhere.md"

    monkeypatch.setattr(Path, "rglob", rglob)
    resp = device.post(
        "/api/documents/index-folder",
        json={"folder_path": str(project)},
        params={"session_id": chat},
        headers=UI,
    )
    assert resp.status_code == 200
    assert "notes.md" in indexed and "elsewhere.md" not in indexed


@pytest.mark.parametrize("caller", ["device", "tunnel"])
def test_library_credential_file_not_served_away_from_the_pc(
    app, device, wide, home, caller
):
    # A row recorded before the policy, or by the PC, is judged when read.
    doc = app.state.db.add_document(
        filename="config.json",
        filepath=str(home / ".docker" / "config.json"),
        file_hash="h" * 64,
        file_size=40,
        chunk_count=1,
    )
    resp = _caller(app, device, caller).get(
        f"/api/documents/{doc['id']}/file", params={"session_id": wide}
    )
    assert resp.status_code == 403 and "registry-secret" not in resp.text


def _library(app, path: Path) -> str:
    return app.state.db.add_document(
        filename=path.name,
        filepath=str(path),
        file_hash=hashlib.sha256(str(path).encode()).hexdigest(),
        file_size=path.stat().st_size,
        chunk_count=1,
    )["id"]


@pytest.mark.parametrize("caller", ["device", "tunnel"])
def test_remote_document_file_stays_in_the_chat(app, device, chat, home, caller):
    client = _caller(app, device, caller)
    elsewhere = _library(app, home / "elsewhere.md")
    notes = _library(app, home / "project" / "notes.md")
    link = home / "project" / "linked.md"
    link.symlink_to(home / "elsewhere.md")
    linked = _library(app, link)

    def get(doc_id, **params):
        return client.get(f"/api/documents/{doc_id}/file", params=params)

    outside = get(elsewhere, session_id=chat)
    unknown = get("no-such-doc", session_id=chat)
    for resp in (outside, unknown, get(notes), get(linked, session_id=chat)):
        assert resp.status_code == 403
        assert "not this chat's" not in resp.text and "elsewhere" not in resp.text
    assert outside.json() == unknown.json()
    assert get(notes).json()["detail"]["code"] == "session_required"

    inside = get(notes, session_id=chat)
    assert inside.status_code == 200 and inside.text.startswith("line 0")
    app.state.db.attach_document(chat, elsewhere)
    attached = get(elsewhere, session_id=chat)
    assert attached.status_code == 200 and attached.text == "not this chat's\n"


def test_pc_opens_any_document_without_naming_a_chat(app, home):
    pc = TestClient(app, client=PC)
    elsewhere = _library(app, home / "elsewhere.md")
    resp = pc.get(f"/api/documents/{elsewhere}/file")
    assert resp.status_code == 200 and resp.text == "not this chat's\n"
    assert pc.get("/api/documents/no-such-doc/file").status_code == 404


def test_pc_adds_any_document_and_a_device_its_chats(app, device, chat, home):
    pc = TestClient(app, client=PC)
    added = pc.post(
        "/api/documents/upload-path",
        json={"filepath": str(home / "elsewhere.md")},
        headers=UI,
    )
    assert added.status_code == 200, added.text
    served = pc.get(f"/api/documents/{added.json()['id']}/file")
    assert served.status_code == 200 and served.text == "not this chat's\n"
    # A credential file is refused even on the PC.
    secret = pc.post(
        "/api/documents/upload-path",
        json={"filepath": str(home / ".docker" / "config.json")},
        headers=UI,
    )
    assert secret.status_code == 403
    assert _pc_folder_job(app, {"folder_path": str(home / "project")})["indexed"] > 0
    notes = device.post(
        "/api/documents/upload-path",
        json={"filepath": str(home / "project" / "notes.md")},
        params={"session_id": chat},
        headers=UI,
    )
    assert notes.status_code == 200


@pytest.fixture
def outside(tmp_path_factory):
    folder = tmp_path_factory.mktemp("outside-home")
    (folder / "away.md").write_text("outside home\n")
    return folder


@pytest.fixture
def private(home):
    keychains = home / "Library" / "Keychains"
    keychains.mkdir(parents=True)
    (keychains / "login.keychain-db").write_text("keychain-secret")
    gaia = home / ".gaia"
    gaia.mkdir(exist_ok=True)
    (gaia / "config.json").write_text('{"tavily_api_key": "gaia-secret"}')
    return home


def test_allowed_device_browses_home_like_the_pc(app, device, private, home):
    pc = TestClient(app, client=PC)
    started = device.get("/api/files/browse").json()
    assert Path(started["current_path"]) == home
    assert started["quick_links"] == pc.get("/api/files/browse").json()["quick_links"]
    names = {e["name"] for e in started["entries"]}
    assert "project" in names and not {".ssh", ".docker", ".gaia"} & names
    assert {".ssh", ".gaia"} <= {
        e["name"] for e in pc.get("/api/files/browse").json()["entries"]
    }

    project = device.get("/api/files/browse", params={"path": str(home / "project")})
    assert Path(project.json()["parent_path"]) == home
    assert not {".env", "id_rsa"} & {e["name"] for e in project.json()["entries"]}
    library = device.get("/api/files/browse", params={"path": str(home / "Library")})
    assert library.status_code == 200 and library.json()["entries"] == []

    elsewhere = device.get(
        "/api/files/preview", params={"path": str(home / "elsewhere.md")}
    )
    assert elsewhere.status_code == 200
    notes = {"path": str(home / "project" / "notes.md"), "lines": 200}
    assert (
        len(device.get("/api/files/preview", params=notes).json()["preview_lines"])
        == REMOTE_PREVIEW_MAX_LINES
    )

    found = device.get("/api/files/search", params={"query": ".md"}).json()
    assert {"notes.md", "elsewhere.md"} <= {r["name"] for r in found["results"]}
    for query in ("keychain", "config.json", "id_"):
        hits = device.get("/api/files/search", params={"query": query}).json()
        assert hits["results"] == [], query
    pc_hits = pc.get("/api/files/search", params={"query": "keychain"}).json()
    assert pc_hits["results"]


@pytest.mark.parametrize(
    "route, target, code",
    [
        ("/api/files/browse", "{outside}", "outside_home"),
        ("/api/files/preview", "{outside}/away.md", "outside_home"),
        ("/api/files/browse", "{home}/escape", "outside_home"),
        ("/api/files/preview", "{home}/escape/away.md", "outside_home"),
        (
            "/api/files/preview",
            "{home}/project/../../{outside_name}/away.md",
            "outside_home",
        ),
        ("/api/files/preview", "{home}/project/../.ssh/config", "credentials_withheld"),
        ("/api/files/preview", "{home}/.ssh/id_ed25519", "credentials_withheld"),
        ("/api/files/preview", "{home}/project/.env", "credentials_withheld"),
        ("/api/files/preview", "{home}/keys.md", "credentials_withheld"),
        ("/api/files/browse", "{home}/.docker", "credentials_withheld"),
        (
            "/api/files/preview",
            "{home}/Library/Keychains/login.keychain-db",
            "credentials_withheld",
        ),
        ("/api/files/preview", "{home}/.gaia/config.json", "credentials_withheld"),
    ],
    ids=[
        "browse-outside-home",
        "preview-outside-home",
        "symlinked-folder-out-of-home",
        "through-a-symlink-out-of-home",
        "dot-dot-out-of-home",
        "dot-dot-into-credentials",
        "ssh-key",
        "dotenv",
        "symlink-to-a-key",
        "credential-folder",
        "keychain",
        "gaia-config",
    ],
)
def test_allowed_device_refused(device, private, home, outside, route, target, code):
    (home / "escape").symlink_to(outside, target_is_directory=True)
    (home / "keys.md").symlink_to(home / ".ssh" / "id_ed25519")
    path = target.format(home=home, outside=outside, outside_name=outside.name)
    resp = device.get(route, params={"path": path})
    assert resp.status_code == 403
    assert resp.json()["detail"]["code"] == code
    for leak in ("PRIVATE KEY", "project-secret", "keychain-secret", "gaia-secret"):
        assert leak not in resp.text
    assert str(outside) not in resp.text and str(home) not in resp.text


def test_device_folder_check_keeps_to_home_and_the_tunnel_does_not_change(
    app, device, home, outside
):
    from gaia.ui.routers.files import OUTSIDE_HOME_REFUSAL

    def check(client, path):
        return client.post(
            "/api/environment/folders/check", json={"path": str(path)}, headers=UI
        ).json()["refusal"]

    tunnel = TestClient(app, client=PC, headers=TUNNEL)
    assert check(device, home / "project") is None
    assert check(device, outside) == OUTSIDE_HOME_REFUSAL
    assert "credentials" in check(device, home / ".ssh")
    assert str(home) not in check(device, home / ".ssh")
    assert check(tunnel, outside) is None
    assert check(TestClient(app, client=PC), outside) is None


@pytest.fixture
def folded(private, home, monkeypatch):
    """A case-insensitive disk, as on macOS and Windows; ``.aws`` is a credential folder."""
    aws = home / ".aws"
    aws.mkdir()
    (aws / "credentials").write_text("aws_secret_access_key = aws-secret\n")
    (aws / "config").write_text("[default]\nregion = aws-secret\n")
    monkeypatch.setattr(
        gaia_security,
        "SECRET_DIRECTORIES",
        {*gaia_security.SECRET_DIRECTORIES, str(aws)},
    )
    # realpath keeps the caller's casing either way, so this runs on any disk.
    monkeypatch.setattr(gaia_security, "CASE_INSENSITIVE_PATHS", True)
    return home


@pytest.mark.parametrize(
    "target",
    [
        ".SSH/config",
        "LIBRARY/Keychains/login.keychain-db",
        "Library/KEYCHAINS/login.keychain-db",
        ".GAIA/config.json",
        ".Aws/credentials",
        ".Aws/config",
    ],
)
def test_allowed_device_refused_whatever_the_casing(device, folded, target):
    resp = device.get("/api/files/preview", params={"path": str(folded / target)})
    assert resp.status_code == 403
    assert resp.json()["detail"]["code"] == "credentials_withheld"
    for leak in ("PRIVATE KEY", "keychain-secret", "gaia-secret", "aws-secret"):
        assert leak not in resp.text


def test_allowed_device_refused_a_hard_link_to_a_credential(device, home):
    link = home / "project" / "notes-copy.md"
    os.link(home / ".ssh" / "config", link)
    resp = device.get("/api/files/preview", params={"path": str(link)})
    assert resp.status_code == 403
    assert resp.json()["detail"]["code"] == "credentials_withheld"
    assert "IdentityFile" not in resp.text
    listing = device.get("/api/files/browse", params={"path": str(home / "project")})
    assert "notes-copy.md" not in {e["name"] for e in listing.json()["entries"]}


@pytest.fixture
def app_data(home, monkeypatch):
    """Folders that hold device-private or credential folders inside them."""
    support = home / "Library" / "Application Support"
    (support / "Slack").mkdir(parents=True)
    (support / "Slack" / "notes.md").write_text("slack-secret\n")
    (support / "Notes").mkdir()
    (support / "Notes" / "plan.md").write_text("plan\n")
    gh = home / ".config" / "gh"
    gh.mkdir(parents=True)
    (gh / "hosts.yml").write_text("oauth_token: gh-secret\n")
    monkeypatch.setattr(
        gaia_security,
        "SECRET_DIRECTORIES",
        {*gaia_security.SECRET_DIRECTORIES, str(gh)},
    )
    return home


def test_device_cannot_pick_a_folder_holding_private_folders(app, device, app_data):
    def check(client, path):
        return client.post(
            "/api/environment/folders/check", json={"path": str(path)}, headers=UI
        ).json()["refusal"]

    home = app_data
    for holder in (home / "Library" / "Application Support", home / ".config"):
        refusal = check(device, holder)
        assert "credentials" in refusal and str(home) not in refusal
    assert check(device, home / "Library" / "Application Support" / "Notes") is None
    # Home is the picker's start; the grant refuses it as too broad, by name only.
    refusal = check(device, home)
    assert "home" in refusal and str(home) not in refusal

    pc = TestClient(app, client=PC)
    assert check(pc, home / ".config") is None
    assert str(home) in check(pc, home)


def test_device_folder_index_and_add_skip_private_files(app, device, wide, app_data):
    home, indexed_by = app_data, []

    def index(client, **params):
        resp = client.post(
            "/api/documents/index-folder",
            json={"folder_path": str(home / "Library" / "Application Support")},
            params=params,
            headers=UI,
        )
        assert resp.status_code == 200, resp.text
        indexed_by.append({d["filename"] for d in resp.json()["documents"]})

    index(device, session_id=wide)
    assert indexed_by[-1] == {"plan.md"}
    slack = str(home / "Library" / "Application Support" / "Slack" / "notes.md")
    added = device.post(
        "/api/documents/upload-path",
        json={"filepath": slack},
        params={"session_id": wide},
        headers=UI,
    )
    assert added.status_code == 403
    assert added.json()["detail"]["code"] == "credentials_withheld"
    assert "slack-secret" not in added.text and str(home) not in added.text

    job = _pc_folder_job(
        app, {"folder_path": str(home / "Library" / "Application Support")}
    )
    indexed_by.append({d["filename"] for d in job["documents"]})
    assert indexed_by[-1] == {"plan.md", "notes.md"}
    pc = TestClient(app, client=PC)
    assert (
        pc.post(
            "/api/documents/upload-path", json={"filepath": slack}, headers=UI
        ).status_code
        == 200
    )


def test_document_refusals_away_from_the_pc_name_no_pc_folder(
    app, device, chat, home, outside
):
    body = {"folder_path": str(outside)}
    away = device.post(
        "/api/documents/index-folder",
        json=body,
        params={"session_id": chat},
        headers=UI,
    )
    assert away.status_code == 403
    assert str(home) not in away.text and str(outside) not in away.text
    pc = TestClient(app, client=PC).post(
        "/api/documents/index-folder", json=body, headers=UI
    )
    assert pc.status_code == 403 and str(outside) in pc.text


def test_file_status_leaves_withheld_paths_unchecked_away_from_the_pc(
    app, device, home
):
    paths = [str(home / ".ssh" / "config"), str(home / "project" / "notes.md")]

    def status(client):
        resp = client.post("/api/files/status", json={"paths": paths}, headers=UI)
        assert resp.status_code == 200, resp.text
        return [entry.get("exists") for entry in resp.json()["files"]]

    assert status(device) == [None, True]
    assert status(TestClient(app, client=PC)) == [True, True]
