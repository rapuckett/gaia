# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Who gets the images and scanned pages of a library file.

Files added from a phone go to the reader the person was asked about. When GAIA
reads a file again by itself, it reads the text; images go only to a reader on
this PC or the image model picked in Settings.
"""

from __future__ import annotations

import asyncio
import contextvars
import hashlib
import json
import os
import shutil
import threading
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

pytest.importorskip("reportlab")

import gaia.llm.lemonade_client as lemonade_client
import gaia.ui.server as server
from gaia.agents.registry import machine_embedding_model
from gaia.agents.tools import rag_tools
from gaia.llm import image_gate, library_files
from gaia.llm.image_gate import images_withheld_from, run_gate, unattended_gate
from gaia.llm.library_files import LibraryFiles
from gaia.rag.sdk import RAGSDK, RAGConfig
from gaia.ui import _chat_helpers as helpers
from gaia.ui import library_reading
from gaia.ui.document_monitor import DocumentMonitor
from gaia.ui.library_reading import ReaderNow, held_for_response
from gaia.ui.sse_handler import SSEOutputHandler
from gaia.ui.unread_images import AGENT_TOO_OLD_FOR_FILES, UnreadImages

from .library_readers import (
    CLOUD_A,
    CLOUD_A2,
    CLOUD_B,
    HERE,
    catalog,
    configure,
    install,
    pdf,
)


@pytest.fixture
def sent(monkeypatch, tmp_path):
    monkeypatch.setenv("GAIA_HOME", str(tmp_path / "gaia-home"))
    configure(last_model=CLOUD_A)
    return install(monkeypatch)


@pytest.fixture
def client(sent, monkeypatch, tmp_path):
    # Inside the home folder, which path uploads are confined to.
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setattr(helpers, "_BOOT_SERVER_WAIT_S", 0, raising=False)
    app = server.create_app(db_path=str(tmp_path / "chat.db"))
    with TestClient(app, client=("127.0.0.1", 50000)) as http:
        http.db = app.state.db
        # Start-up rewrites config.json, over what a test would set meanwhile.
        jobs = app.state.dispatch_queue._jobs
        for _ in range(500):
            if all(job.completed_at for job in jobs.values()):
                break
            time.sleep(0.02)
        yield http


def rag(tmp_path):
    return RAGSDK(
        RAGConfig(
            allowed_paths=[str(tmp_path)],
            cache_dir=str(tmp_path / "rag-cache"),
            show_stats=False,
        )
    )


def edit(path, **kwargs):
    time.sleep(0.02)
    pdf(path, **kwargs)
    later = time.time() + 5
    os.utime(path, (later, later))


def add_from_library(client, path, **body):
    """Add *path* and return its row."""
    response = client.post(
        "/api/documents/upload-path", json={"filepath": str(path), **body}
    )
    assert response.status_code == 200, response.text
    return response.json()


def wait_for_changes(client):
    monitor = DocumentMonitor(db=client.db, index_fn=server._index_document)
    asyncio.run(monitor._check_documents())


def folder_job(client, folder, **body):
    response = client.post(
        "/api/documents/index-folder", json={"folder_path": str(folder), **body}
    )
    assert response.status_code == 200, response.text
    for _ in range(600):
        job = client.get(
            f"/api/documents/index-jobs/{response.json()['job_id']}"
        ).json()
        if job["state"] != "running":
            return job
        time.sleep(0.05)
    raise AssertionError("the folder job did not end")


# ── Added by a person ──────────────────────────────────────────────────────


def test_a_reader_switched_during_a_folder_add_gets_no_images(client, sent, tmp_path):
    folder = tmp_path / "docs"
    folder.mkdir()
    for name in ("a", "b", "c"):
        pdf(folder / f"{name}.pdf", text=f"File {name}")
    sent.on_image = lambda _m: configure(last_model=CLOUD_B)

    folder_job(client, folder, image_reader="fireworks")

    assert sent.images == [CLOUD_A]


# ── Read again by GAIA ─────────────────────────────────────────────────────


def test_a_changed_library_file_sends_no_images_to_a_cloud(client, sent, tmp_path):
    path = pdf(tmp_path / "notes.pdf", text="First")
    configure(last_model=HERE)
    add_from_library(client, path)
    configure(last_model=CLOUD_A)
    edit(path, text="Second")

    wait_for_changes(client)

    assert sent.to_cloud() == []


def test_a_retry_after_an_outage_keeps_the_reader_of_the_add(client, sent, tmp_path):
    path = pdf(tmp_path / "notes.pdf")
    sent.embedder_down = True
    row = add_from_library(client, path)
    assert row["indexing_status"] == "failed"
    sent.embedder_down = False
    sent.images.clear()
    configure(last_model=CLOUD_B)

    client.post(f"/api/documents/{row['id']}/reindex")

    assert sent.images == []


def test_a_watched_folder_sends_no_images_to_a_cloud(sent, tmp_path):
    chat_agent = pytest.importorskip("gaia_reference.chat_agent")
    index = rag(tmp_path)
    agent = SimpleNamespace(
        rag=index,
        indexed_files=set(),
        _is_path_allowed=lambda _p: True,
        _clear_document_restore_failure=lambda _p: None,
    )
    path = pdf(tmp_path / "new.pdf")

    chat_agent.ChatAgent.reindex_file(agent, str(path))

    assert index.indexed_files
    assert sent.to_cloud() == []


def test_a_changed_file_searched_in_a_chat_sends_no_images(sent, tmp_path):
    path = pdf(tmp_path / "notes.pdf", text="First")
    index = rag(tmp_path)
    configure(last_model=HERE)
    index.config.vlm_model = HERE
    assert index.index_document(str(path))["success"]
    index.config.vlm_model = CLOUD_A
    edit(path, text="Second")
    host = SimpleNamespace(indexed_files={str(path)})

    contextvars.copy_context().run(rag_tools._bring_current, host, index, [str(path)])

    assert any("Second" in chunk for chunk in index.chunks)
    assert sent.to_cloud() == []


# ── The reader stays with the document ─────────────────────────────────────


def held(client, doc_id):
    [doc] = [
        d for d in client.get("/api/documents").json()["documents"] if d["id"] == doc_id
    ]
    return doc["images_held"]


def read_again(client, doc_id, reader=None):
    body = {} if reader is None else {"json": {"image_reader": reader}}
    response = client.post(f"/api/documents/{doc_id}/reindex", **body)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("image_reader", ["amd", "this_pc", "model:other"])
def test_an_add_for_another_reader_reads_the_text_and_says_so(
    client, sent, tmp_path, image_reader
):
    path = pdf(tmp_path / "notes.pdf")

    row = add_from_library(client, path, image_reader=image_reader)

    assert row["indexing_status"] == "complete" and row["chunk_count"] > 0
    assert row["images_held"] == {
        "state": "added",
        "reader": "fireworks",
        "provider": "Fireworks AI",
        "reads_soon": False,
        "failed": False,
        "agreed": False,
    }
    assert sent.to_cloud() == []


def test_an_add_for_the_reader_in_use_sends_its_images(client, sent, tmp_path):
    row = add_from_library(
        client, pdf(tmp_path / "notes.pdf"), image_reader="fireworks"
    )
    assert sent.images == [CLOUD_A]
    assert row["images_held"] is None


@pytest.mark.parametrize(
    "settings, reader",
    [
        ({"last_model": CLOUD_A}, "fireworks"),
        ({"last_model": HERE, "vision_model": CLOUD_B}, "amd"),
        ({"last_model": HERE}, "this_pc"),
    ],
)
def test_the_active_model_names_the_reader_an_add_takes(
    client, sent, tmp_path, settings, reader
):
    configure(**settings)
    active = client.get("/api/providers/active").json()
    assert active["image_reader"] == reader

    row = add_from_library(client, pdf(tmp_path / "notes.pdf"), image_reader=reader)

    assert len(sent.images) == 1 and row["images_held"] is None


def test_an_add_that_names_nobody_works_as_before(client, sent, tmp_path):
    row = add_from_library(client, pdf(tmp_path / "notes.pdf"))
    assert sent.images == [CLOUD_A]
    assert row["images_held"] is None


def test_a_new_scan_for_another_reader_is_kept_unread(client, sent, tmp_path):
    path = pdf(tmp_path / "scan.pdf", text="")

    row = add_from_library(client, path, image_reader="amd")

    assert (row["indexing_status"], row["error_kind"]) == ("failed", "images_withheld")
    assert row["images_held"]["state"] == "added_unread"
    assert sent.to_cloud() == []


def upload(client, path, **data):
    with open(path, "rb") as f:
        return client.post(
            "/api/documents/upload", files={"file": (path.name, f)}, data=data
        )


def test_an_uploaded_scan_for_another_reader_keeps_its_copy(client, sent, tmp_path):
    response = upload(client, pdf(tmp_path / "scan.pdf", text=""), image_reader="amd")
    assert response.status_code == 200, response.text
    row = response.json()
    assert row["images_held"]["state"] == "added_unread"
    assert sent.to_cloud() == []

    row = read_again(client, row["id"], "fireworks")

    assert sent.images == [CLOUD_A]
    assert (row["indexing_status"], row["images_held"]) == ("complete", None)


def test_an_empty_reader_is_refused_not_ignored(client, sent, tmp_path):
    path = pdf(tmp_path / "notes.pdf")
    assert upload(client, path, image_reader="").status_code == 422
    for reader in ("", None):
        body = {"filepath": str(path), "image_reader": reader}
        assert client.post("/api/documents/upload-path", json=body).status_code == 422
    assert sent.images == []


def test_a_large_file_read_in_the_background_keeps_its_reader(
    client, sent, tmp_path, monkeypatch
):
    monkeypatch.setattr("gaia.ui.routers.documents.LARGE_FILE_THRESHOLD", 10)
    row = add_from_library(client, pdf(tmp_path / "big.pdf"), image_reader="amd")
    assert client.db.get_document(row["id"])["image_reader"] == "amd"
    for _ in range(600):
        if client.db.get_document(row["id"])["indexing_status"] != "indexing":
            break
        time.sleep(0.05)

    assert held(client, row["id"])["state"] == "added"
    assert sent.to_cloud() == []


def test_a_folder_file_never_reached_keeps_its_reader(client, sent, tmp_path):
    """GAIA ended before the job got there; the next start marks the row failed."""
    path = pdf(tmp_path / "late.pdf")
    [doc_id] = client.db.add_waiting_documents(
        [(path.name, str(path), path.stat().st_size)]
    ).values()
    client.db.set_document_images(doc_id, image_reader="fireworks")
    client.db.update_document_status(doc_id, "failed", last_error="interrupted")
    configure(last_model=CLOUD_B)

    row = read_again(client, doc_id)

    assert sent.to_cloud() == []
    assert row["images_held"]["reader"] == "amd"


def test_a_folder_job_records_the_reader_before_it_reads(client, sent, tmp_path):
    folder = tmp_path / "docs"
    folder.mkdir()
    for name in ("a", "b"):
        pdf(folder / f"{name}.pdf", text=f"File {name}")
    seen = []
    sent.on_image = lambda _m: seen.append(
        {d["filename"]: d["image_reader"] for d in client.db.list_documents()}
    )

    folder_job(client, folder, image_reader="fireworks")

    assert seen[0] == {"a.pdf": "fireworks", "b.pdf": "fireworks"}


def test_a_document_from_before_readers_were_kept_sends_nothing(client, sent, tmp_path):
    row = add_from_library(client, pdf(tmp_path / "old.pdf"), image_reader="amd")
    client.db.set_document_images(
        row["id"], image_reader=None, images_held=None, images_held_model=None
    )
    client.db.update_document_status(row["id"], "failed", last_error="interrupted")

    row = read_again(client, row["id"])

    assert sent.to_cloud() == []
    assert row["images_held"]["state"] == "added"


def test_an_old_database_gains_the_columns(tmp_path):
    import sqlite3

    from gaia.ui.database import ChatDatabase

    path = tmp_path / "old.db"
    ChatDatabase(str(path)).close()
    with sqlite3.connect(path) as conn:
        for column in ("image_reader", "images_held", "images_held_model"):
            conn.execute(f"ALTER TABLE documents DROP COLUMN {column}")
        conn.execute(
            "INSERT INTO documents (id, filename, filepath, file_hash) "
            "VALUES ('d', 'a.pdf', '/a.pdf', 'h')"
        )
    db = ChatDatabase(str(path))
    try:
        doc = db.get_document("d")
        assert (doc["image_reader"], doc["images_held"]) == (None, None)
    finally:
        db.close()


# ── Read again ─────────────────────────────────────────────────────────────


def test_read_again_goes_only_to_the_reader_named(client, sent, tmp_path):
    row = add_from_library(client, pdf(tmp_path / "notes.pdf"), image_reader="amd")
    assert row["images_held"]["reader"] == "fireworks"
    configure(last_model=CLOUD_B)

    row = read_again(client, row["id"], "fireworks")

    assert sent.to_cloud() == []
    assert row["images_held"] == {
        "state": "added",
        "reader": "amd",
        "provider": "the AMD LLM Gateway",
        "reads_soon": False,
        "failed": False,
        "agreed": False,
    }

    row = read_again(client, row["id"], "amd")

    assert sent.images == [CLOUD_B]
    assert row["images_held"] is None


def test_a_reader_switched_while_reading_again_gets_nothing(client, sent, tmp_path):
    path = pdf(tmp_path / "notes.pdf", scans=3)
    row = add_from_library(client, path, image_reader="this_pc")
    sent.on_image = lambda _m: configure(last_model=CLOUD_B)

    read_again(client, row["id"], "fireworks")

    assert CLOUD_B not in sent.to_cloud()


# ── What the library's own watch leaves behind ─────────────────────────────


def changed_in_library(client, sent, path, **kwargs):
    configure(last_model=HERE)
    row = add_from_library(client, path)
    configure(last_model=CLOUD_A)
    sent.images.clear()
    edit(path, **kwargs)
    wait_for_changes(client)
    return row["id"]


def test_a_changed_file_has_its_new_text_and_says_what_waits(client, sent, tmp_path):
    path = pdf(tmp_path / "notes.pdf", text="First")
    doc_id = changed_in_library(client, sent, path, text="Second")

    assert held(client, doc_id) == {
        "state": "changed",
        "reader": "fireworks",
        "provider": "Fireworks AI",
        "reads_soon": False,
        "failed": False,
        "agreed": False,
    }
    # Its new version is the library's now, so the next look finds no change.
    before = len(sent.others)
    wait_for_changes(client)
    assert len(sent.others) == before
    assert sent.to_cloud() == []


def test_a_changed_scan_keeps_what_the_library_had(client, sent, tmp_path):
    path = pdf(tmp_path / "scan.pdf", text="")
    doc_id = changed_in_library(client, sent, path, text="", scans=2)

    doc = client.db.get_document(doc_id)
    assert doc["indexing_status"] == "complete" and doc["chunk_count"] > 0
    assert held(client, doc_id)["state"] == "changed_unread"
    assert sent.to_cloud() == []

    row = read_again(client, doc_id, "fireworks")

    assert sent.images == [CLOUD_A, CLOUD_A]
    assert row["images_held"] is None
    sent.images.clear()
    wait_for_changes(client)
    assert sent.images == []


def test_a_changed_file_goes_to_the_image_model_picked_in_settings(
    client, sent, tmp_path
):
    path = pdf(tmp_path / "notes.pdf", text="First")
    configure(last_model=HERE)
    row = add_from_library(client, path)
    configure(last_model=HERE, vision_model=CLOUD_A)
    sent.images.clear()
    edit(path, text="Second")

    wait_for_changes(client)

    assert sent.images == [CLOUD_A]
    assert held(client, row["id"]) is None


def test_held_images_are_read_once_a_reader_on_this_pc_is_back(client, sent, tmp_path):
    path = pdf(tmp_path / "notes.pdf", text="First")
    doc_id = changed_in_library(client, sent, path, text="Second")
    configure(last_model=HERE)

    wait_for_changes(client)

    assert held(client, doc_id) is None
    assert sent.images == [HERE]


def test_an_added_file_is_not_sent_to_a_reader_picked_later(client, sent, tmp_path):
    row = add_from_library(client, pdf(tmp_path / "a.pdf"), image_reader="this_pc")
    configure(last_model=HERE, vision_model=CLOUD_B)

    wait_for_changes(client)

    assert sent.to_cloud() == []
    assert held(client, row["id"])["reader"] == "amd"


# ── Who the row and the apps name now ──────────────────────────────────────


def listed_elsewhere(monkeypatch, model):
    """The server's list says *model* is a cloud one, though GAIA declares it."""
    listed = [
        {**m, "recipe": "cloud", "cloud_provider": "proxy"} if m["id"] == model else m
        for m in catalog()
    ]
    monkeypatch.setattr(
        "gaia.llm.lemonade_client.LemonadeClient.list_models",
        lambda *_a, **_k: {"data": listed},
    )
    monkeypatch.setattr("gaia.ui.library_reading._proven", {})


def test_a_reader_the_list_doesnt_prove_here_is_reported_as_unknown(
    client, sent, tmp_path, monkeypatch
):
    configure(last_model=HERE)
    listed_elsewhere(monkeypatch, HERE)

    active = client.get("/api/providers/active").json()

    assert active["images_remote"] is None
    assert active["image_reader"] == f"model:{HERE}"
    row = add_from_library(client, pdf(tmp_path / "a.pdf"), image_reader="this_pc")
    assert row["images_held"]["reader"] == f"model:{HERE}"
    assert row["images_held"]["provider"] is None
    assert sent.images == []

    # The yes the phone then gets is for that model, and holds.
    row = read_again_from_phone(client, row["id"], f"model:{HERE}")
    assert sent.images == [HERE] and row["images_held"] is None


def read_again_from_phone(client, doc_id, reader):
    """As the device route calls it: the request doesn't come from this PC."""
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr("gaia.ui.routers.documents.is_local_pc", lambda _r: False)
        return read_again(client, doc_id, reader)


def test_the_pc_itself_never_sends_images_to_a_reader_without_a_name(
    client, sent, tmp_path, monkeypatch
):
    configure(last_model=HERE)
    listed_elsewhere(monkeypatch, HERE)
    row = add_from_library(client, pdf(tmp_path / "a.pdf"), image_reader="this_pc")
    before = client.db.get_document(row["id"])

    response = client.post(
        f"/api/documents/{row['id']}/reindex", json={"image_reader": f"model:{HERE}"}
    )

    assert response.status_code == 422
    assert "Settings" in response.json()["detail"]
    assert sent.images == []
    assert client.db.get_document(row["id"]) == before


def test_a_changed_scan_put_back_no_longer_says_changed(client, sent, tmp_path):
    path = pdf(tmp_path / "scan.pdf", text="")
    first = path.read_bytes()
    doc_id = changed_in_library(client, sent, path, text="", scans=2)
    assert held(client, doc_id)["state"] == "changed_unread"

    path.write_bytes(first)
    later = time.time() + 20
    os.utime(path, (later, later))
    wait_for_changes(client)

    assert held(client, doc_id) is None
    assert client.db.get_document(doc_id)["indexing_status"] == "complete"
    assert sent.to_cloud() == []


def test_a_row_names_the_reader_set_now_not_the_one_it_waited_for(
    client, sent, tmp_path
):
    row = add_from_library(client, pdf(tmp_path / "a.pdf"), image_reader="amd")
    assert row["images_held"]["provider"] == "Fireworks AI"

    configure(last_model=HERE)

    assert held(client, row["id"]) == {
        "state": "added",
        "reader": "this_pc",
        "provider": None,
        "reads_soon": True,
        "failed": False,
        "agreed": False,
    }


def waits_for_this_pc(client, tmp_path):
    """The id of a file whose images wait, now that a model on this PC reads them."""
    row = add_from_library(client, pdf(tmp_path / "a.pdf"), image_reader="this_pc")
    assert row["images_held"]["reader"] == "fireworks"
    configure(last_model=HERE)
    return row["id"]


def sweep(client):
    """One look of the watch the app itself runs."""
    client.portal.call(client.app.state.document_monitor._check_documents)


def test_the_library_reads_a_waiting_file_itself_as_the_row_says(
    client, sent, tmp_path
):
    doc_id = waits_for_this_pc(client, tmp_path)
    assert held(client, doc_id)["reads_soon"] is True

    sweep(client)

    assert held(client, doc_id) is None
    assert sent.images == [HERE]


def test_a_row_promises_no_second_try_after_the_first_left_images_unread(
    client, sent, tmp_path, monkeypatch
):
    doc_id = waits_for_this_pc(client, tmp_path)
    with monkeypatch.context() as patch:
        patch.setattr(
            "gaia.llm.vlm_client.VLMClient.check_availability", lambda _self: False
        )
        sweep(client)

    waiting = held(client, doc_id)
    assert waiting["reader"] == "this_pc" and waiting["reads_soon"] is False
    sweep(client)
    assert sent.images == []

    row = read_again(client, doc_id, "this_pc")
    assert row["images_held"] is None and sent.images == [HERE]


def test_a_row_promises_nothing_while_the_model_list_cant_be_read(
    client, sent, tmp_path, monkeypatch
):
    doc_id = waits_for_this_pc(client, tmp_path)

    def down(*_a, **_k):
        raise lemonade_client.LemonadeClientError("not reachable")

    monkeypatch.setattr("gaia.llm.lemonade_client.LemonadeClient.list_models", down)
    monkeypatch.setattr("gaia.ui.library_reading._proven", {})

    assert held(client, doc_id)["reads_soon"] is False


def test_a_picked_model_nobody_could_place_isnt_promised_to_be_this_pc(
    client, sent, tmp_path, monkeypatch
):
    doc_id = changed_in_library(client, sent, pdf(tmp_path / "a.pdf"), text="Second")
    configure(last_model=CLOUD_A, vision_model=HERE)
    assert held(client, doc_id)["reads_soon"] is True

    def down(*_a, **_k):
        raise lemonade_client.LemonadeClientError("not reachable")

    monkeypatch.setattr("gaia.llm.lemonade_client.LemonadeClient.list_models", down)
    monkeypatch.setattr("gaia.ui.library_reading._proven", {})

    assert held(client, doc_id)["reads_soon"] is False


def test_a_row_promises_nothing_when_nobody_watches_the_library(client, sent, tmp_path):
    doc_id = waits_for_this_pc(client, tmp_path)
    client.portal.call(client.app.state.document_monitor.stop)

    assert held(client, doc_id)["reads_soon"] is False


def test_read_again_on_this_pc_sends_nothing_when_a_cloud_took_over(
    client, sent, tmp_path
):
    doc_id = waits_for_this_pc(client, tmp_path)
    assert held(client, doc_id)["reader"] == "this_pc"
    configure(last_model=CLOUD_B)

    row = read_again(client, doc_id, "this_pc")

    assert sent.images == []
    assert row["images_held"]["provider"] == "the AMD LLM Gateway"


def test_a_provider_called_this_pc_is_never_this_pc(
    client, sent, tmp_path, monkeypatch
):
    provider = {
        "id": "this_pc",
        "name": "This PC",
        "base_url": "https://api.example.com/v1",
        "auth_header_name": "Authorization",
        "auth_header_prefix": "Bearer ",
    }
    model = "this_pc.vision"
    entry = {**catalog()[1], "id": model, "cloud_provider": "this_pc"}
    monkeypatch.setitem(lemonade_client._CLOUD_MODELS, model, entry)
    monkeypatch.setattr(
        "gaia.llm.lemonade_client.LemonadeClient.list_models",
        lambda *_a, **_k: {"data": [*catalog(), entry]},
    )
    configure(last_model=model, cloud_providers=[provider])

    active = client.get("/api/providers/active").json()
    assert active["image_reader"] == "this_pc@unplaced"
    row = add_from_library(client, pdf(tmp_path / "a.pdf"), image_reader="this_pc")

    assert row["images_held"]["reader"] == "this_pc@unplaced"
    assert sent.images == []


# ── In a chat ──────────────────────────────────────────────────────────────


def test_a_restored_session_sends_no_images(sent, tmp_path):
    module = pytest.importorskip("gaia_reference.chat_agent")
    path = str(pdf(tmp_path / "notes.pdf"))
    saved = SimpleNamespace(
        indexed_documents=[path], watched_directories=[], chat_history=[]
    )
    agent = SimpleNamespace(
        rag=rag(tmp_path),
        indexed_files=set(),
        watch_directories=[],
        session_manager=SimpleNamespace(load_session=lambda _id: saved),
    )

    assert module.ChatAgent.load_session(agent, "s")

    assert agent.indexed_files == {path}
    assert sent.to_cloud() == []


def test_a_folder_watched_on_request_sends_no_images(sent, tmp_path, monkeypatch):
    from gaia.agents.base.tools import _TOOL_REGISTRY
    from gaia.agents.tools.file_monitor_tools import FileToolsMixin

    folder = tmp_path / "watched"
    folder.mkdir()
    pdf(folder / "a.pdf")
    agent = FileToolsMixin()
    agent.rag = rag(tmp_path)
    agent.indexed_files = set()
    agent.watch_directories = []
    agent.path_validator = agent.rag.path_validator
    agent._watch_directory = lambda _d: True
    agent._auto_save_session = lambda: None
    monkeypatch.setattr("gaia.agents.base.tools._TOOL_REGISTRY", dict(_TOOL_REGISTRY))
    agent.register_file_tools()
    from gaia.agents.base import tools

    result = tools._TOOL_REGISTRY["add_watch_directory"]["function"](str(folder))

    assert result["files_indexed"] == 1, result
    assert sent.to_cloud() == []


def test_a_watched_folder_stops_being_read_when_the_run_is_stopped(tmp_path):
    from gaia.agents.base import tools
    from gaia.agents.tools.file_monitor_tools import FileToolsMixin
    from gaia.tool_cancellation import ToolCancelled, set_tool_cancel_event

    folder = tmp_path / "watched"
    folder.mkdir()
    for name in ("a.pdf", "b.pdf", "c.pdf"):
        (folder / name).write_bytes(b"%PDF-")
    stop, read, saved = threading.Event(), [], []

    def index_document(path):
        read.append(path)
        stop.set()
        return {"success": True}

    agent = FileToolsMixin()
    agent.rag = SimpleNamespace(index_document=index_document)
    agent.indexed_files = set()
    agent.watch_directories = []
    agent.path_validator = SimpleNamespace(
        validate_read=lambda _p: (True, ""), is_path_allowed=lambda *_a, **_k: True
    )
    agent._watch_directory = lambda _d: True
    agent._auto_save_session = lambda: saved.append(set(agent.indexed_files))
    before = dict(tools._TOOL_REGISTRY)
    set_tool_cancel_event(stop)
    try:
        agent.register_file_tools()
        watch = tools._TOOL_REGISTRY["add_watch_directory"]["function"]
        with pytest.raises(ToolCancelled):
            watch(str(folder))
    finally:
        set_tool_cancel_event(None)
        tools._TOOL_REGISTRY.clear()
        tools._TOOL_REGISTRY.update(before)

    assert len(read) == 1
    assert saved == [set(read)]


def test_a_watched_file_follows_the_rule_saved_since(tmp_path, monkeypatch):
    path = tmp_path / "notes.pdf"
    path.write_bytes(b"notes")
    monkeypatch.setattr(image_gate, "picked_in_settings", lambda _model: True)

    def told(reader):
        sha256 = hashlib.sha256(b"notes").hexdigest()
        entry = {"path": str(path), "image_reader": reader, "sha256": sha256}
        return {"complete": True, "files": [entry]}

    saved = {"now": told("fireworks")}
    host = SimpleNamespace(read_library=lambda: saved["now"])

    def withheld(**kwargs):
        with rag_tools.own_reading(host, None, str(path), **kwargs):
            return images_withheld_from(CLOUD_A)

    rag_tools.note_library(host, told("fireworks"))
    assert withheld(watching=True) is None
    saved["now"] = told("this_pc")
    assert withheld(watching=True)
    assert withheld() is None, "a chat's own reading goes by what it was told"
    saved["now"] = {"complete": False, "files": []}
    assert withheld(watching=True)
    rag_tools.note_library(host, told("this_pc"))
    saved["now"] = {"complete": True, "files": []}
    assert withheld(watching=True), "the list it was told still holds"


def test_the_agents_watch_reads_the_saved_library(agent, sent, monkeypatch):
    path = pdf(agent.work / "notes.pdf", text="Fresh")
    asked = []

    def saved():
        asked.append(True)
        return {"complete": False, "files": []}

    monkeypatch.setattr(library_reading, "saved_library_files", saved)
    rag_tools.note_library(agent, {"complete": True, "files": []})

    agent.reindex_file(str(path))

    assert asked
    assert any("Fresh" in chunk for chunk in agent.rag.chunks)
    assert sent.to_cloud() == []


def test_a_library_scan_attached_to_a_chat_is_not_sent(sent, tmp_path):
    path = str(pdf(tmp_path / "scan.pdf", text=""))
    index = rag(tmp_path)
    host = SimpleNamespace(indexed_files=set())
    rag_tools.note_read_before(host, [path])

    with rag_tools.own_reading(host, index, path):
        result = index.index_document(path)

    assert not result["success"]
    assert result["images_withheld_from"] == "Fireworks AI"
    assert sent.to_cloud() == []


def test_a_file_the_person_just_attached_is_read_as_before(sent, tmp_path):
    path = str(pdf(tmp_path / "scan.pdf", text=""))
    index = rag(tmp_path)
    with rag_tools.own_reading(SimpleNamespace(), index, path):
        assert index.index_document(path)["success"]
    assert sent.images == [CLOUD_A]


def test_a_changed_scan_is_not_served_from_its_old_version(sent, tmp_path):
    path = pdf(tmp_path / "scan.pdf", text="")
    index = rag(tmp_path)
    assert index.index_document(str(path))["success"]
    sent.images.clear()
    edit(path, text="", scans=2)
    host = SimpleNamespace(indexed_files={str(path)})

    left_out = rag_tools._bring_current(host, index, [str(path)])

    assert list(left_out) == [str(path)]
    assert "Fireworks AI" in left_out[str(path)]["message"]
    assert "old indexed text is not served" in left_out[str(path)]["message"]
    assert sent.to_cloud() == []


def test_a_search_names_the_files_whose_images_went_unread(sent, tmp_path):
    path = str(pdf(tmp_path / "notes.pdf"))
    index = rag(tmp_path)
    host = SimpleNamespace()
    rag_tools.note_read_before(host, [path])
    with rag_tools.own_reading(host, index, path):
        assert index.index_document(path)["success"]
    result = {"instruction": "Answer."}

    rag_tools._note_unread_images(index, result, [path])

    assert result["images_not_read"][0]["file"] == "notes.pdf"
    assert "Fireworks AI" in result["instruction"]
    assert "never present these files as complete" in result["instruction"]


def test_a_runs_result_hears_of_every_file_not_only_the_named(sent, tmp_path):
    index = rag(tmp_path)
    paths = [str(tmp_path / f"{n}.pdf") for n in range(7)]
    held = {"unread_image_pages": 1, "images_withheld_from": "Fireworks AI"}
    index.file_metadata.update({path: held for path in paths})
    gate, run = unattended_gate(), UnreadImages()
    run.follow(gate)
    result = {"instruction": "Answer."}

    with run_gate(gate):
        rag_tools._note_unread_images(index, result, paths, SimpleNamespace())

    assert len(result["images_not_read"]) == 5
    assert "; and 2 more" in result["instruction"]
    [item] = run.notice["items"]
    assert item["files"] == ["0.pdf", "1.pdf", "2.pdf"]
    assert item["more"] == 4


def test_a_changed_file_never_has_its_text_split_by_a_cloud(sent, tmp_path):
    path = pdf(tmp_path / "notes.pdf", text="First", scans=0)
    index = rag(tmp_path)
    assert index.index_document(str(path))["success"]
    index.config.use_llm_chunking = True
    index.config.model = CLOUD_A
    edit(path, text="Second", scans=0)

    left_out = rag_tools._bring_current(SimpleNamespace(), index, [str(path)])

    assert str(path) in left_out
    assert sent.to_cloud() == []


# ── The real agent: a file event, and a whole turn ─────────────────────────


@pytest.fixture
def agent(sent, tmp_path, monkeypatch):
    module = pytest.importorskip("gaia_reference.chat_agent")
    monkeypatch.setenv("GAIA_MEMORY_DISABLED", "1")
    monkeypatch.setattr(
        "gaia.llm.lemonade_manager.LemonadeManager.ensure_ready",
        lambda *_a, **_k: True,
    )
    work = (tmp_path / "work").resolve()
    work.mkdir()
    built = module.ChatAgent(
        module.ChatAgentConfig(
            silent_mode=True, max_steps=5, allowed_paths=[str(work)], streaming=False
        )
    )
    built._rag_config.cache_dir = str(tmp_path / "rag-cache")
    built._rag_config.vlm_model = CLOUD_A
    built.work = work
    yield built
    built.stop_watching()


@pytest.mark.parametrize("scans", [0, 1])
def test_a_file_saved_in_a_watched_folder_is_read_without_its_images(
    agent, sent, scans
):
    assert agent._watch_directory(str(agent.work))

    path = pdf(agent.work / "new.pdf", text="Fresh", scans=scans)

    deadline = time.monotonic() + 30
    while str(path) not in agent.indexed_files and time.monotonic() < deadline:
        time.sleep(0.05)
    assert agent.file_handlers[0].wait_idle(timeout=30)
    assert any("Fresh" in chunk for chunk in agent.rag.chunks)
    assert sent.to_cloud() == []


def ask(agent, monkeypatch, tool, **args):
    """One whole turn: the model calls *tool*, then answers. Returns the tool's result."""
    requests = []
    call = {
        "id": "call-1",
        "type": "function",
        "function": {"name": tool, "arguments": json.dumps(args)},
    }
    script = [
        json.dumps(
            {"__tool_calls__": [call], "finish_reason": "tool_calls", "content": None}
        ),
        "Here is what the file says.",
    ]

    def chat(messages, model=None, stream=False, **kwargs):
        if not kwargs.get("tools"):
            reply = "[]"
        else:
            requests.append(json.loads(json.dumps(messages)))
            reply = script.pop(0)
        return iter([reply]) if stream else reply

    client = agent.chat.llm_client
    monkeypatch.setattr(client, "chat", chat)
    for name, value in (
        ("get_last_usage", None),
        ("get_last_ttft_seconds", None),
        ("get_last_finish_reason", "stop"),
        ("get_last_reasoning", None),
    ):
        monkeypatch.setattr(client, name, lambda *_a, _v=value, **_k: _v)
    monkeypatch.setattr(agent.chat, "get_stats", lambda: {})
    agent.process_query("What does my file say?")
    assert not script, "the turn ended before the model answered"
    [result] = [m for m in requests[-1] if m.get("tool_call_id") == "call-1"]
    return result["content"]


def attached(agent, sent, path):
    """*path* read with its images, then left open in the chat."""
    assert agent.rag.index_document(str(path))["success"]
    agent.indexed_files.add(str(path))
    sent.images.clear()


@pytest.mark.parametrize(
    "tool, args",
    [
        ("query_documents", {"query": "sentence number"}),
        ("search_indexed_chunks", {"pattern": "sentence number"}),
        ("search_indexed_chunks", {"pattern": "no such words"}),
    ],
)
def test_a_turn_reads_a_changed_files_text_and_is_told_what_waits(
    agent, sent, monkeypatch, tool, args
):
    path = pdf(agent.work / "notes.pdf", text="First")
    attached(agent, sent, path)
    edit(path, text="Second")

    told = ask(agent, monkeypatch, tool, **args)

    assert sent.to_cloud() == []
    assert any("Second" in chunk for chunk in agent.rag.chunks)
    assert "images_not_read" in told and "Fireworks AI" in told
    assert "never present these files as complete" in told


def test_a_turn_reading_changed_text_makes_no_cloud_request(agent, sent, monkeypatch):
    path = pdf(agent.work / "notes.pdf", text="First", scans=0)
    attached(agent, sent, path)
    edit(path, text="Second", scans=0)

    told = ask(agent, monkeypatch, "query_documents", query="sentence number")

    assert "Second" in told and "First" not in told
    assert sent.to_cloud() == []


@pytest.mark.parametrize("tool", ["query_documents", "search_indexed_chunks"])
def test_a_turn_never_cites_the_old_version_of_a_changed_scan(
    agent, sent, monkeypatch, tool
):
    typed = pdf(agent.work / "typed.pdf", text="Typed", scans=0)
    scan = pdf(agent.work / "scan.pdf", text="")
    for path in (typed, scan):
        attached(agent, sent, path)
    assert any("text read from the image" in chunk for chunk in agent.rag.chunks)
    edit(scan, text="", scans=2)

    args = {"query": "text"} if tool == "query_documents" else {"pattern": "text"}
    told = ask(agent, monkeypatch, tool, **args)

    assert "text read from the image" not in told
    assert "scan.pdf" in told and "Fireworks AI" in told
    assert sent.to_cloud() == []


# ── What a chat may do with a library file ─────────────────────────────────


def open_chat(client, agent, *attached_ids):
    """Tell *agent* about the library, as a turn from the desktop does."""
    helpers._tell_library(agent, client.db, list(attached_ids))


def attach(client, agent, row):
    open_chat(client, agent, row["id"])
    agent._index_documents([row["filepath"]])


def reads_images_with(agent, model, **settings):
    configure(**settings)
    agent._rag_config.vlm_model = model


def test_a_held_file_the_chat_opens_unattached_sends_no_images(
    client, agent, sent, monkeypatch
):
    path = pdf(agent.work / "notes.pdf")
    row = add_from_library(client, path, image_reader="this_pc")
    assert row["images_held"]["state"] == "added"
    open_chat(client, agent)

    told = ask(agent, monkeypatch, "index_document", file_path=str(path))

    assert sent.to_cloud() == []
    assert "Fireworks AI" in told and '"status": "success"' in told


def test_a_yes_for_one_provider_does_not_reach_the_one_picked_in_settings(
    client, agent, sent
):
    reads_images_with(agent, CLOUD_B, last_model=HERE, vision_model=CLOUD_B)
    path = pdf(agent.work / "notes.pdf")
    row = add_from_library(client, path, image_reader="fireworks")
    assert row["images_held"]["reader"] == "amd"

    attach(client, agent, row)

    assert any("Typed" in chunk for chunk in agent.rag.chunks)
    assert sent.to_cloud() == []


def test_a_file_one_provider_read_does_not_reach_another_from_a_chat(
    client, agent, sent
):
    """The chat's document cache is empty, so it opens the file itself."""
    row = add_from_library(
        client, pdf(agent.work / "notes.pdf"), image_reader="fireworks"
    )
    assert sent.images == [CLOUD_A] and row["images_held"] is None
    sent.images.clear()
    reads_images_with(agent, CLOUD_B, last_model=HERE, vision_model=CLOUD_B)

    attach(client, agent, row)

    assert any("Typed" in chunk for chunk in agent.rag.chunks)
    assert sent.to_cloud() == []


def test_a_pushed_out_scan_is_still_one_gaia_read_before(agent, sent):
    path = pdf(agent.work / "scan.pdf", text="")
    attached(agent, sent, path)
    agent.rag.remove_document(str(path))
    agent.indexed_files.clear()
    edit(path, text="", scans=2)

    agent._index_documents([str(path)])

    assert sent.to_cloud() == []


def test_an_agreed_reader_still_in_use_reads_an_unchanged_file(client, agent, sent):
    row = add_from_library(
        client, pdf(agent.work / "notes.pdf"), image_reader="fireworks"
    )
    sent.images.clear()

    attach(client, agent, row)

    assert sent.images == [CLOUD_A]


@pytest.mark.parametrize("asked", [False, True])
def test_a_yes_covers_only_the_version_it_was_given_for(client, agent, sent, asked):
    """The library read the edited version on this PC; that is no yes to anyone."""
    path = pdf(agent.work / "notes.pdf")
    row = add_from_library(client, path, image_reader="fireworks")
    sent.images.clear()
    configure(last_model=HERE)
    edit(path)
    if asked:
        read_again(client, row["id"])
    else:
        wait_for_changes(client)
    assert sent.images == [HERE] and held(client, row["id"]) is None

    configure(last_model=CLOUD_A)
    attach(client, agent, row)

    assert sent.to_cloud() == []


def test_an_edited_file_goes_to_the_image_model_picked_in_settings(client, agent, sent):
    path = pdf(agent.work / "notes.pdf", text="First")
    row = add_from_library(client, path, image_reader="fireworks")
    sent.images.clear()
    reads_images_with(agent, CLOUD_B, last_model=HERE, vision_model=CLOUD_B)
    edit(path, text="Second")

    attach(client, agent, row)

    assert sent.images == [CLOUD_B]


def test_a_phone_turns_own_question_decides_over_the_library(client, agent, sent):
    from gaia.llm.image_gate import ImageGate, image_gate

    row = add_from_library(client, pdf(agent.work / "notes.pdf"), image_reader="amd")
    with image_gate(ImageGate()):
        attach(client, agent, row)
    assert sent.to_cloud() == []

    agent.rag.remove_document(row["filepath"])
    agent.indexed_files.clear()
    with image_gate(ImageGate(CLOUD_A)):
        attach(client, agent, row)
    assert sent.images == [CLOUD_A]


@pytest.mark.parametrize(
    "entry",
    [
        {},
        {"sha256": "content"},
        {"image_reader": "", "sha256": "content"},
        {"image_reader": 7, "sha256": "content"},
        {"image_reader": "someone", "sha256": "content"},
        {"image_reader": "fireworks"},
        {"image_reader": "fireworks", "sha256": None},
        {"image_reader": "fireworks", "sha256": "not a hash"},
    ],
)
def test_an_entry_the_agent_cant_use_sends_nothing(agent, sent, entry):
    """Even with the reader picked in Settings, which an edited file may go to."""
    reads_images_with(agent, CLOUD_A, last_model=HERE, vision_model=CLOUD_A)
    path = pdf(agent.work / "notes.pdf")
    if entry.get("sha256") == "content":
        entry = {**entry, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
    rag_tools.note_library(
        agent, {"complete": True, "files": [{"path": str(path), **entry}]}
    )

    agent._index_documents([str(path)])

    assert any("Typed" in chunk for chunk in agent.rag.chunks)
    assert sent.to_cloud() == []


@pytest.mark.parametrize(
    "told",
    [
        None,
        {},
        {"files": []},
        {"complete": False, "files": []},
        {"complete": "yes", "files": []},
        {"complete": True, "files": None},
        {"complete": True, "files": ["notes.pdf"]},
        {"complete": True, "files": [{"image_reader": None}]},
    ],
)
def test_a_library_the_agent_doesnt_know_whole_sends_nothing(
    agent, sent, monkeypatch, told
):
    path = pdf(agent.work / "notes.pdf")
    rag_tools.note_library(agent, told)

    ask(agent, monkeypatch, "index_document", file_path=str(path))

    assert any("Typed" in chunk for chunk in agent.rag.chunks)
    assert sent.to_cloud() == []


def test_a_copy_that_cant_be_checked_keeps_its_images_here(
    client, agent, sent, monkeypatch
):
    path = pdf(agent.work / "notes.pdf")
    add_from_library(client, path, image_reader="this_pc")
    other = agent.work / "copy.pdf"
    shutil.copy(path, other)
    open_chat(client, agent)

    def locked(_path):
        raise PermissionError("locked")

    monkeypatch.setattr("gaia.llm.library_files._sha256_of", locked)

    ask(agent, monkeypatch, "index_document", file_path=str(other))

    assert sent.to_cloud() == []


def told_library(folder, count):
    """What a chat is told of *count* files, each agreed for one provider."""
    files = []
    for number in range(count):
        path = folder / f"listed-{number}.txt"
        path.write_text(f"listed {number}")
        sha256 = hashlib.sha256(path.read_bytes()).hexdigest()
        files.append({"path": str(path), "image_reader": "fireworks", "sha256": sha256})
    return LibraryFiles({"complete": True, "files": files})


def counted(monkeypatch, module, name):
    """The paths ``module.name`` is called with."""
    real, calls = getattr(module, name), []

    def count(path, **kwargs):
        calls.append(str(path))
        return real(path, **kwargs)

    monkeypatch.setattr(module, name, count)
    return calls


def test_a_file_outside_the_library_costs_one_look_at_it(tmp_path, monkeypatch):
    library = told_library(tmp_path, 4)
    looks = counted(monkeypatch, os, "stat")
    outside = [tmp_path / "one.txt", tmp_path / "two.txt"]
    for path in outside:
        path.write_text(path.name)
        for _ in range(3):
            assert library.gate_for(str(path)) is None

    listed = [path for path in looks if "listed-" in path]
    assert len(listed) == 4 * len(outside)


def test_a_file_is_hashed_once_per_lookup(tmp_path, monkeypatch):
    library = told_library(tmp_path, 2)
    copy = tmp_path / "copy.txt"
    shutil.copy(tmp_path / "listed-1.txt", copy)
    hashed = counted(monkeypatch, library_files, "_sha256_of")

    assert library.gate_for(str(copy)) is not None
    assert hashed == [str(copy)]


needs_change_times = pytest.mark.skipif(
    os.name == "nt", reason="files are read every time on Windows"
)


def test_a_file_is_read_every_time_where_times_hide_an_edit(tmp_path, monkeypatch):
    library = told_library(tmp_path, 1)
    path = str(tmp_path / "listed-0.txt")
    monkeypatch.setattr(library_files, "_SETTLED_NS", -1)
    monkeypatch.setattr(library_files, "_TIMES_SHOW_EDITS", False)
    hashed = counted(monkeypatch, library_files, "_sha256_of")

    library.gate_for(path)
    library.gate_for(path)

    assert hashed == [path, path]


@needs_change_times
def test_a_file_that_did_not_change_is_read_once(tmp_path, monkeypatch):
    library = told_library(tmp_path, 1)
    path = tmp_path / "listed-0.txt"
    monkeypatch.setattr(library_files, "_SETTLED_NS", -1)
    hashed = counted(monkeypatch, library_files, "_sha256_of")

    for _ in range(3):
        kept = library.gate_for(str(path))
    assert hashed == [str(path)]
    assert kept.withheld_from(CLOUD_B)

    # As long as before, with the old time put back.
    before = os.stat(path)
    while os.stat(path).st_ctime_ns == before.st_ctime_ns:
        path.write_text("LISTED 0")
        os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
    library.gate_for(str(path))
    assert hashed == [str(path)] * 2


def test_a_file_changed_a_moment_ago_is_read_again(tmp_path, monkeypatch):
    library = told_library(tmp_path, 1)
    path = str(tmp_path / "listed-0.txt")
    monkeypatch.setattr(library_files, "_SETTLED_NS", 10**18)
    hashed = counted(monkeypatch, library_files, "_sha256_of")

    library.gate_for(path)
    library.gate_for(path)

    assert hashed == [path, path]


@needs_change_times
def test_the_files_remembered_stay_few(tmp_path, monkeypatch):
    library = told_library(tmp_path, 4)
    monkeypatch.setattr(library_files, "_SETTLED_NS", -1)
    monkeypatch.setattr(library_files, "_KNOWN_FILES", 2)
    for number in range(4):
        library.gate_for(str(tmp_path / f"listed-{number}.txt"))

    assert len(library_files._known_content) == 2


def test_a_file_looked_up_before_it_was_saved_into_the_library_is_found(tmp_path):
    library = told_library(tmp_path, 1)
    new, other = tmp_path / "new.txt", tmp_path / "other.txt"
    new.write_text("new version")
    os.link(new, other)
    assert library.gate_for(str(other)) is None

    os.replace(new, tmp_path / "listed-0.txt")

    assert library.gate_for(str(other)) is not None


def test_another_name_is_known_after_the_file_was_replaced(
    client, agent, sent, monkeypatch
):
    path = pdf(agent.work / "notes.pdf")
    add_from_library(client, path, image_reader="this_pc")
    open_chat(client, agent)
    first = agent.work / "first.pdf"
    os.link(path, first)
    assert agent.library_files.gate_for(str(first)) is not None
    os.replace(pdf(agent.work / "saved.pdf", text="New", scans=2), path)
    second = agent.work / "second.pdf"
    os.link(path, second)

    ask(agent, monkeypatch, "index_document", file_path=str(second))

    assert sent.to_cloud() == []


@pytest.mark.parametrize("how", ["hard link", "copy"])
def test_a_library_file_under_another_name_is_the_same_file(
    client, agent, sent, monkeypatch, how
):
    path = pdf(agent.work / "notes.pdf")
    add_from_library(client, path, image_reader="this_pc")
    other = agent.work / "other.pdf"
    os.link(path, other) if how == "hard link" else shutil.copy(path, other)
    open_chat(client, agent)

    ask(agent, monkeypatch, "index_document", file_path=str(other))

    assert sent.to_cloud() == []


def test_a_file_outside_the_library_is_read_as_before(client, agent, sent, monkeypatch):
    add_from_library(client, pdf(agent.work / "a.pdf"), image_reader="this_pc")
    open_chat(client, agent)
    other = pdf(agent.work / "b.pdf", text="Other")

    ask(agent, monkeypatch, "index_document", file_path=str(other))

    assert sent.images == [CLOUD_A]


def test_a_long_library_is_cut_and_says_so(client, sent, tmp_path, monkeypatch):
    rows = [
        add_from_library(client, pdf(tmp_path / f"{n}.pdf", text=n), image_reader="amd")
        for n in ("one", "two", "three")
    ]
    monkeypatch.setattr(library_reading, "LIBRARY_FILES_LIMIT", 2)

    told = library_reading.library_files(client.db, [rows[0]["id"]])

    assert told["complete"] is False
    assert [f["path"] for f in told["files"]] == [
        rows[0]["filepath"],
        rows[2]["filepath"],
    ]
    assert told["files"][0]["image_reader"] == "amd"
    monkeypatch.setattr(library_reading, "LIBRARY_FILES_LIMIT", 3)
    assert library_reading.library_files(client.db)["complete"] is True


def test_the_agent_is_told_what_the_library_would_allow(client, sent, tmp_path):
    from gaia.ui.library_reading import library_files

    changed = changed_in_library(client, sent, pdf(tmp_path / "a.pdf"), text="New")
    late = pdf(tmp_path / "late.pdf")
    [waiting] = client.db.add_waiting_documents(
        [(late.name, str(late), late.stat().st_size)]
    ).values()
    client.db.set_document_images(waiting, image_reader="fireworks")

    by_id = {
        client.db.get_document(i)["filepath"]: client.db.get_document(i)
        for i in (changed, waiting)
    }
    files = {f["path"]: f for f in library_files(client.db)["files"]}

    assert set(files) == set(by_id)
    edited = files[client.db.get_document(changed)["filepath"]]
    assert edited["image_reader"] is None and "sha256" in edited
    # Its content was never read, so no answer holds for it.
    assert files[str(late)] == {"path": str(late), "image_reader": "fireworks"}


def test_the_saved_library_is_read_without_the_app(monkeypatch, tmp_path):
    from gaia.ui.database import ChatDatabase, default_db_path

    monkeypatch.setenv("GAIA_HOME", str(tmp_path / "home"))
    assert library_reading.saved_library_files() == {"complete": True, "files": []}

    default_db_path().parent.mkdir(parents=True)
    db = ChatDatabase(str(default_db_path()))
    try:
        path = pdf(tmp_path / "a.pdf")
        doc = db.add_document("a.pdf", str(path), "a" * 64, chunk_count=1)
        db.set_document_images(doc["id"], image_reader="fireworks")
        told = library_reading.saved_library_files()
        assert told == library_reading.library_files(db)
        assert told["files"][0]["image_reader"] == "fireworks"
    finally:
        db.close()


def test_a_saved_library_that_cannot_be_read_is_not_complete(monkeypatch, tmp_path):
    from gaia.ui.database import default_db_path

    monkeypatch.setenv("GAIA_HOME", str(tmp_path / "home"))
    default_db_path().parent.mkdir(parents=True)
    default_db_path().write_bytes(b"not a database" * 100)

    assert library_reading.saved_library_files() == {"complete": False, "files": []}


def test_a_file_just_dropped_into_the_chat_is_left_out(client, sent, tmp_path):
    from gaia.ui.library_reading import library_files

    path = pdf(tmp_path / "new.pdf")
    [doc_id] = client.db.add_waiting_documents(
        [(path.name, str(path), path.stat().st_size)]
    ).values()

    assert library_files(client.db, [doc_id]) == {"complete": True, "files": []}
    assert len(library_files(client.db)["files"]) == 1


@pytest.mark.parametrize("tool", ["index_document", "query_documents"])
def test_read_again_reaches_an_open_chat(client, agent, sent, monkeypatch, tool):
    path = pdf(agent.work / "notes.pdf")
    row = add_from_library(client, path, image_reader="this_pc")
    attach(client, agent, row)
    assert not any("text read from the image" in c for c in agent.rag.chunks)
    # The library's own index writes the cache the chat reads.
    monkeypatch.setattr(
        "gaia.rag.sdk.RAGConfig.cache_dir", agent._rag_config.cache_dir, raising=False
    )
    monkeypatch.setattr(server, "_index_document", _index_into(agent))

    row = read_again(client, row["id"], "fireworks")
    assert row["images_held"] is None and sent.images == [CLOUD_A]
    sent.images.clear()
    args = (
        {"file_path": str(path)}
        if tool == "index_document"
        else {"query": "sentence number"}
    )
    told = ask(agent, monkeypatch, tool, **args)

    assert any("text read from the image" in c for c in agent.rag.chunks)
    assert "nobody has agreed" not in told and "Already indexed" not in told
    assert sent.to_cloud() == []


def _index_into(agent):
    """The library's index of a copy, in the cache *agent* shares with it."""

    async def index(path, display_name=None, progress_key=None):
        library = RAGSDK(
            RAGConfig(
                allowed_paths=[str(path.parent)],
                cache_dir=agent._rag_config.cache_dir,
                vlm_model=CLOUD_A,
                show_stats=False,
            )
        )
        result = library.index_document(str(path), display_name=display_name)
        assert result["success"], result
        return result["num_chunks"]

    return index


@pytest.mark.parametrize(
    "tool, args",
    [
        ("summarize_document", {"file_path": "notes.pdf"}),
        ("dump_document", {"file_name": "notes.pdf"}),
    ],
)
def test_a_whole_document_tool_uses_the_new_text_and_names_unread_images(
    agent, sent, monkeypatch, tool, args
):
    path = pdf(agent.work / "notes.pdf", text="First")
    attached(agent, sent, path)
    edit(path, text="Second")
    seen = []
    monkeypatch.setattr(
        rag_tools, "_summary_text", lambda _c, prompt: seen.append(prompt) or "Short."
    )

    told = ask(agent, monkeypatch, tool, **args)

    if tool == "dump_document":
        seen.append(open(json.loads(told)["output_path"], encoding="utf-8").read())
    assert "Second" in seen[0] and "First" not in seen[0]
    assert "images_not_read" in told and "Fireworks AI" in told
    assert sent.to_cloud() == []


@pytest.mark.parametrize("text, state", [("Typed", "added"), ("", "added_unread")])
def test_a_row_offers_the_images_a_chat_could_not_have(
    client, agent, sent, text, state
):
    """The library read them once, and its document cache is gone since."""
    path = pdf(agent.work / "notes.pdf", text=text)
    row = add_from_library(client, path)
    assert row["images_held"] is None
    sent.images.clear()
    reads_images_with(agent, CLOUD_B, last_model=CLOUD_B)
    open_chat(client, agent, row["id"])
    handler = SSEOutputHandler(background_mode=True)

    helpers._index_rag_with_progress(agent, [str(path)], handler)
    assert sent.to_cloud() == []
    asyncio.run(helpers._add_indexed_documents_to_library(client.db, "s", handler))

    assert held(client, row["id"]) == {
        "state": state,
        "reader": "amd",
        "provider": "the AMD LLM Gateway",
        "reads_soon": False,
        "failed": False,
        "agreed": False,
    }
    assert client.db.get_document(row["id"])["indexing_status"] == "complete"


def test_a_row_offers_nothing_the_library_may_read_itself(client, sent, tmp_path):
    """Refused in a phone's turn only: the row's own reader is still agreed."""
    from gaia.ui.library_reading import record_held

    row = add_from_library(client, pdf(tmp_path / "a.pdf"), image_reader="fireworks")

    record_held(client.db, row["filepath"], text_read=True)

    assert held(client, row["id"]) is None


# ── Old and new versions of the agent and the PC app ───────────────────────


@pytest.mark.parametrize("contract, told", [("2.36", False), ("2.37", True)])
def test_only_an_agent_that_takes_the_field_is_sent_it(
    sent, monkeypatch, tmp_path, contract, told
):
    from .test_image_consent import _turn

    path = str(pdf(tmp_path / "notes.pdf"))
    library = {"complete": True, "files": [{"path": path, "image_reader": None}]}
    [body], errors = _turn(
        monkeypatch,
        {},
        model=HERE,
        contract=contract,
        documents=[path],
        library_files=library,
    )
    assert errors == []
    assert body["documents"] == [path]
    assert body.get("library_files") == (library if told else None)
    assert ("library_files" in body) is told


@pytest.mark.parametrize("takes", [True, False])
def test_an_agent_that_lists_the_field_is_sent_it_at_any_version(
    sent, monkeypatch, tmp_path, takes
):
    from .test_image_consent import _turn

    library = {"complete": False, "files": []}
    [body], errors = _turn(
        monkeypatch,
        {"library_files": takes},
        model=HERE,
        contract="2.27",
        library_files=library,
    )
    assert errors == []
    assert body.get("library_files") == (library if takes else None)


def _kept(image_reader):
    entry = {"path": "/a.pdf", "image_reader": image_reader, "sha256": "0" * 64}
    return {"complete": True, "files": [entry]}


OLDER_GAIACPP = {"vision_model": True, "library_files": False}


@pytest.mark.parametrize(
    "library, reads",
    [
        (_kept("this_pc"), False),
        (_kept(None), True),
        (_kept("fireworks"), True),
        ({"complete": False, "files": []}, False),
        ({"complete": True, "files": []}, True),
    ],
)
def test_an_agent_that_cannot_hold_a_files_rule_gets_no_reader_off_the_pc(
    sent, monkeypatch, library, reads
):
    from .test_image_consent import CLOUD_READER, _configure, _turn

    _configure(vision_model=CLOUD_READER)
    [body], errors = _turn(monkeypatch, OLDER_GAIACPP, library_files=library)
    assert errors == [], "the message itself still goes through"
    assert "library_files" not in body
    assert body.get("vision_model") == (CLOUD_READER if reads else None)
    if reads:
        assert "vision_unavailable" not in body
    else:
        assert "Update GAIA" in body["vision_unavailable"]


def test_that_agent_keeps_a_reader_on_the_pc_and_a_newer_one_any(sent, monkeypatch):
    from gaia.llm.lemonade_client import DEFAULT_MODEL_NAME

    from .test_image_consent import CLOUD_READER, _configure, _turn

    _configure()
    [body], _ = _turn(monkeypatch, OLDER_GAIACPP, library_files=_kept("this_pc"))
    assert body["vision_model"] == DEFAULT_MODEL_NAME
    _configure(vision_model=CLOUD_READER)
    newer = {"vision_model": True, "library_files": True}
    [body], _ = _turn(monkeypatch, newer, library_files=_kept("this_pc"))
    assert body["vision_model"] == CLOUD_READER, "it holds the rule itself"


def test_a_phones_own_yes_decides_for_that_agent_too(sent, monkeypatch):
    from .test_image_consent import CLOUD_READER, _configure, _turn

    _configure(vision_model=CLOUD_READER)
    [body], _ = _turn(
        monkeypatch,
        OLDER_GAIACPP,
        away=True,
        images_allowed=["fireworks"],
        library_files=_kept("this_pc"),
    )
    assert body["vision_model"] == CLOUD_READER


#: A gaiacpp that takes neither field reads images with the chat's own model.
OLDEST_GAIACPP = {"skills": True}


@pytest.mark.parametrize("capabilities", [OLDEST_GAIACPP, {}])
def test_an_agent_that_takes_neither_field_stops_the_turn(
    sent, monkeypatch, capabilities
):
    from .test_image_consent import CLOUD_READER, _turn

    bodies, [error] = _turn(
        monkeypatch, capabilities, model=CLOUD_READER, library_files=_kept("this_pc")
    )
    assert bodies == [], "the agent is not given the message"
    assert error["content"] == AGENT_TOO_OLD_FOR_FILES
    assert helpers._turn_retryable(None, None, error["content"]) is not False


@pytest.mark.parametrize(
    "model, library",
    [
        (HERE, _kept("this_pc")),
        ("fireworks.qwen3-vl", {"complete": True, "files": []}),
        ("fireworks.qwen3-vl", _kept("fireworks")),
    ],
)
def test_everyone_else_on_that_agent_is_answered(sent, monkeypatch, model, library):
    from .test_image_consent import CLOUD_READER, _configure, _turn

    # The picked reader is off this PC, and this agent never uses it.
    _configure(vision_model=CLOUD_READER)
    [body], errors = _turn(
        monkeypatch, OLDEST_GAIACPP, model=model, library_files=library
    )
    assert errors == []
    assert "vision_unavailable" not in body


@pytest.mark.parametrize("saved", ["", None])
@pytest.mark.parametrize("away", [False, True])
@pytest.mark.parametrize(
    "settings, runs_on",
    [
        # The model picked last is off this PC, and such a turn doesn't use it.
        ({"default_model": HERE, "last_model": CLOUD_A}, HERE),
        ({"default_model": "", "last_model": HERE}, HERE),
        ({"default_model": "claude-opus-4-8", "last_model": HERE}, HERE),
        ({"default_model": "", "last_model": ""}, HERE),
        ({"default_model": CLOUD_A, "last_model": HERE}, None),
        ({"default_model": "", "last_model": CLOUD_A}, None),
    ],
)
def test_a_chat_with_no_saved_model_is_judged_by_the_one_it_runs_on(
    sent, monkeypatch, saved, away, settings, runs_on
):
    from .test_image_consent import _turn

    configure(**settings)
    bodies, errors = _turn(
        monkeypatch,
        OLDEST_GAIACPP,
        model=saved,
        away=away,
        library_files=_kept("this_pc"),
    )
    if runs_on:
        assert errors == []
        assert [body["model"] for body in bodies] == [runs_on], "and it is named"
    else:
        assert bodies == [] and len(errors) == 1


def _send_through_the_app(client, monkeypatch, message, *, model):
    """One message in a chat whose saved model is *model*: ``(proxy, response, chat)``."""
    from gaia.ui.sidecar import daemon_client

    from .test_image_consent import _Proxy

    proxy = _Proxy(OLDEST_GAIACPP)
    proxy.list_grants = lambda _session_id: {"grants": []}
    handle = SimpleNamespace(api_version="2.27", program="gaiacpp", proxy=lambda: proxy)
    monkeypatch.setattr(daemon_client, "acquire_handle", lambda _id: handle)
    monkeypatch.setattr(helpers, "_replay_cloud_key_for_relay", lambda *_a: True)
    monkeypatch.setattr(helpers, "_should_relay_to_sidecar", lambda *_a, **_k: True)
    monkeypatch.setattr(helpers, "_library_told", lambda *_a: _kept("this_pc"))
    session = client.db.create_session(agent_type="gaia")
    client.db.update_session(session["id"], model=model)
    assert client.db.get_session(session["id"])["model"] == model

    response = client.post(
        "/api/chat/send",
        json={"session_id": session["id"], "message": message, "stream": True},
    )
    assert response.status_code == 200, response.text
    return proxy, response, client.db.get_messages(session["id"])


def test_a_chat_saved_without_a_model_is_answered_on_the_local_default(
    client, monkeypatch
):
    proxy, _response, chat = _send_through_the_app(
        client, monkeypatch, "Read a.pdf", model=""
    )
    [body] = proxy.bodies
    assert body["model"] == HERE
    assert chat[-1]["content"] == "ok"


def test_the_message_it_was_not_given_stays_in_the_chat(client, monkeypatch):
    proxy, response, chat = _send_through_the_app(
        client, monkeypatch, "Read a.pdf", model=CLOUD_A
    )
    assert proxy.bodies == []
    question, answer = chat
    assert (question["role"], question["content"]) == ("user", "Read a.pdf")
    assert answer["content"] == AGENT_TOO_OLD_FOR_FILES
    events = [
        json.loads(line[len("data: ") :])
        for line in response.text.splitlines()
        if line.startswith("data: ")
    ]
    [done] = [e for e in events if e["type"] == "done"]
    assert done["failed"] is True, "so the app offers Try again"
    assert done.get("retryable") is not False


def test_a_file_with_no_reader_is_kept_from_a_model_that_was_not_picked():
    told = _kept(None)
    assert library_files.kept_from(told, "fireworks.x") == []
    [kept] = library_files.kept_from(told, "fireworks.x", picked=False)
    assert kept["path"] == "/a.pdf"


# ── Pages the reader could not read ────────────────────────────────────────


def fails_on(sent, *numbers):
    """The next images with these numbers fail, counted from 1; ``...`` is every one."""
    count = iter(range(1, 1000))

    def on_image(_model):
        number = next(count)
        if number in numbers or ... in numbers:
            raise lemonade_client.LemonadeClientError("the model crashed")

    sent.images.clear()
    sent.on_image = on_image


def text_of(path):
    """The text the library has of *path*, from the index it keeps on disk."""
    index = RAGSDK(
        RAGConfig(
            allowed_paths=[str(path.parent)],
            embedding_model=machine_embedding_model(),
            show_stats=False,
        )
    )
    assert index.index_document(str(path))["from_cache"]
    return "\n".join(index.chunks)


READ = "text read from the image"


def test_a_page_the_model_here_fails_on_keeps_the_row(client, sent, tmp_path):
    configure(last_model=HERE)
    path = pdf(tmp_path / "scans.pdf", scans=3)
    fails_on(sent, 2)

    row = add_from_library(client, path, image_reader="this_pc")

    assert (row["indexing_status"], row["last_error"]) == ("complete", None)
    assert row["images_held"] == {
        "state": "added",
        "reader": "this_pc",
        "provider": None,
        "reads_soon": False,
        "failed": True,
        "agreed": False,
    }
    assert held(client, row["id"]) == row["images_held"]
    assert "Typed words" in text_of(path) and text_of(path).count(READ) == 2


@pytest.mark.parametrize("named", [{"image_reader": "fireworks"}, {}])
def test_a_cloud_reader_that_fails_keeps_the_row_and_the_text(
    client, sent, tmp_path, named
):
    path = pdf(tmp_path / "scans.pdf", scans=3)
    fails_on(sent, ...)

    row = add_from_library(client, path, **named)

    assert row["indexing_status"] == "complete" and row["chunk_count"] > 0
    assert row["images_held"]["failed"] is True
    assert row["images_held"]["provider"] == "Fireworks AI"
    assert "Typed words" in text_of(path)
    # A model that reads nothing isn't asked for every page.
    assert len(sent.images) == 2


@pytest.mark.parametrize("model", [HERE, CLOUD_A])
def test_the_watch_does_not_ask_a_reader_that_failed_again(
    client, sent, tmp_path, model
):
    configure(last_model=model)
    reader = "this_pc" if model == HERE else "fireworks"
    fails_on(sent, 1)
    row = add_from_library(
        client, pdf(tmp_path / "scans.pdf", scans=2), image_reader=reader
    )
    assert row["images_held"]["failed"] is True
    sent.images.clear()

    sweep(client)
    sweep(client)
    # As after a restart: this one has never tried the file.
    wait_for_changes(client)

    assert sent.images == []
    assert held(client, row["id"])["failed"] is True
    assert held(client, row["id"])["reads_soon"] is False


def test_the_button_sends_only_the_failed_page_each_time(client, sent, tmp_path):
    path = pdf(tmp_path / "scans.pdf", scans=3)
    fails_on(sent, 2)
    row = add_from_library(client, path, image_reader="fireworks")
    assert sent.images == [CLOUD_A] * 3

    fails_on(sent, ...)
    row = read_again(client, row["id"], "fireworks")

    assert sent.images == [CLOUD_A]
    assert row["indexing_status"] == "complete"
    assert row["images_held"]["failed"] is True
    assert text_of(path).count(READ) == 2

    fails_on(sent)
    row = read_again(client, row["id"], "fireworks")

    assert sent.images == [CLOUD_A]
    assert row["images_held"] is None and held(client, row["id"]) is None
    assert text_of(path).count(READ) == 3


def test_another_reader_gets_a_failed_page_only_after_a_yes(client, sent, tmp_path):
    path = pdf(tmp_path / "scans.pdf", scans=2)
    fails_on(sent, 1)
    row = add_from_library(client, path, image_reader="fireworks")
    fails_on(sent)
    configure(last_model=CLOUD_B)

    sweep(client)
    unnamed = read_again(client, row["id"])
    assert sent.images == []
    assert unnamed["images_held"]["failed"] is True
    assert unnamed["images_held"]["reader"] == "amd"

    row = read_again(client, row["id"], "amd")
    assert sent.images == [CLOUD_B] and row["images_held"] is None


def test_the_watch_reads_a_failed_page_once_a_model_here_can(client, sent, tmp_path):
    path = pdf(tmp_path / "scans.pdf", scans=2)
    fails_on(sent, 1)
    row = add_from_library(client, path, image_reader="fireworks")
    fails_on(sent)
    configure(last_model=HERE)
    assert held(client, row["id"])["reads_soon"] is True

    sweep(client)

    assert sent.images == [HERE]
    assert held(client, row["id"]) is None
    assert text_of(path).count(READ) == 2


def test_an_edited_file_is_read_again_by_the_reader_that_failed(client, sent, tmp_path):
    configure(last_model=HERE)
    path = pdf(tmp_path / "scans.pdf", text="First", scans=2)
    fails_on(sent, 1)
    row = add_from_library(client, path, image_reader="this_pc")
    assert row["images_held"]["failed"] is True
    fails_on(sent)
    edit(path, text="Second", scans=2)

    sweep(client)

    assert sent.images == [HERE] * 2
    assert held(client, row["id"]) is None


def test_a_changed_file_the_model_here_fails_on_keeps_its_row(client, sent, tmp_path):
    path = pdf(tmp_path / "scans.pdf", text="First", scans=2)
    row = add_from_library(client, path, image_reader="fireworks")
    assert row["images_held"] is None
    configure(last_model=HERE)
    edit(path, text="Second", scans=2)
    fails_on(sent, 2)

    sweep(client)

    assert held(client, row["id"])["failed"] is True
    # The yes was for the version before.
    configure(last_model=CLOUD_A)
    fails_on(sent)
    read_again(client, row["id"])
    assert sent.images == []


def failed_row(client, sent, tmp_path):
    """A document one page of which Fireworks, the reader agreed to, failed on."""
    path = pdf(tmp_path / "scans.pdf", scans=3)
    fails_on(sent, 2)
    row = add_from_library(client, path, image_reader="fireworks")
    fails_on(sent)
    assert row["images_held"]["failed"] is True
    return row, path


@pytest.mark.parametrize(
    "model, agreed",
    [(CLOUD_A, True), (CLOUD_A2, True), (CLOUD_B, False), (HERE, False)],
)
def test_a_row_says_whether_the_yes_covers_who_reads_now(
    client, sent, tmp_path, model, agreed
):
    row, _path = failed_row(client, sent, tmp_path)
    assert row["images_held"]["agreed"] is True
    configure(last_model=model)

    assert held(client, row["id"])["agreed"] is agreed

    # Without a new yes the images go exactly where the row says they may.
    read_again(client, row["id"])
    assert sent.images == ([model] if agreed or model == HERE else [])


@pytest.mark.parametrize("settings", [{}, {"vision_model": CLOUD_A}])
def test_a_row_with_no_yes_on_record_claims_none(client, sent, tmp_path, settings):
    row, _path = failed_row(client, sent, tmp_path)
    configure(last_model=CLOUD_A, **settings)
    client.db.set_document_images(row["id"], image_reader=None)
    assert held(client, row["id"])["agreed"] is False


def test_a_yes_is_not_claimed_for_a_changed_file(client, sent, tmp_path):
    row, path = failed_row(client, sent, tmp_path)
    edit(path, text="New words", scans=3)
    now = held(client, row["id"])
    assert (now["failed"], now["agreed"]) == (True, False)


def test_a_scan_the_reader_fails_on_says_the_model_failed(client, sent, tmp_path):
    fails_on(sent, ...)
    row = add_from_library(
        client, pdf(tmp_path / "scan.pdf", text=""), image_reader="fireworks"
    )
    assert row["indexing_status"] == "failed"
    assert row["error_kind"] != "empty"
    assert CLOUD_A in row["last_error"]


def test_a_document_without_a_record_of_failed_pages_shows_no_row(tmp_path):
    import sqlite3

    from gaia.ui.database import ChatDatabase

    path = tmp_path / "old.db"
    ChatDatabase(str(path)).close()
    with sqlite3.connect(path) as conn:
        conn.execute("ALTER TABLE documents DROP COLUMN image_readers_failed")
        conn.execute(
            "INSERT INTO documents (id, filename, filepath, file_hash, images_held) "
            "VALUES ('d', 'a.pdf', '/a.pdf', 'h', NULL), "
            "('e', 'b.pdf', '/b.pdf', 'i', 'added')"
        )
    db = ChatDatabase(str(path))
    now = ReaderNow("fireworks", "Fireworks AI")
    try:
        assert held_for_response(db.get_document("d"), now) is None
        assert held_for_response(db.get_document("e"), now)["failed"] is False
    finally:
        db.close()


def test_a_chat_names_the_file_a_page_of_which_could_not_be_read(sent, tmp_path):
    configure(last_model=HERE)
    path = str(pdf(tmp_path / "scans.pdf", scans=3))
    index = rag(tmp_path)
    index.config.vlm_model = HERE
    fails_on(sent, 2)
    assert index.index_document(path)["success"]
    result = {"instruction": "Answer."}

    rag_tools._note_unread_images(index, result, [path])

    assert result["images_not_read"] == [
        {
            "file": "scans.pdf",
            "pages": 1,
            "reason": "some of its images and scanned pages couldn't be read",
        }
    ]
    assert "never present these files as complete" in result["instruction"]
