import os
import sys
import tempfile

sys.path.insert(0, os.path.abspath("src"))

import pytest

from gaia.llm import image_gate
from gaia.llm.image_gate import (
    image_left_unread,
    images_withheld_from,
    reading_document,
)
from gaia.messaging.ingest import (
    ingest_document_to_rag,
    ingest_image_to_vlm,
    library_rule,
)


class DummyVLM:
    def __init__(self, *args, **kwargs):
        self.vlm_model = "dummy-vlm"

    def extract_from_image(self, image_bytes, **kwargs):
        return "extracted-text"


def test_ingest_image_to_vlm_monkeypatch(monkeypatch):
    # Patch VLMClient used by ingest helpers
    monkeypatch.setattr("gaia.messaging.ingest.VLMClient", DummyVLM)

    with tempfile.NamedTemporaryFile(delete=False) as tf:
        tf.write(b"\x89PNG\r\n\x1a\n" + b"data")
        tf.flush()
        path = tf.name

    try:
        res = ingest_image_to_vlm(path)
        assert res["status"] == "success"
        assert "extracted-text" in res["text"]
    finally:
        os.remove(path)


class _Session:
    def __init__(self, rag_enabled):
        self.rag_enabled = rag_enabled
        self.calls = []

    def enable_rag(self, documents, **rag_kwargs):
        self.calls.append(("enable_rag", documents, rag_kwargs))
        self.rag_enabled = True
        return True

    def add_document(self, path):
        self.calls.append(("add_document", path))
        return True


def test_first_document_enables_rag_on_the_session(monkeypatch):
    monkeypatch.setattr(
        "gaia.agents.registry.machine_embedding_model", lambda: "the-pc-embedder"
    )
    session = _Session(rag_enabled=False)
    assert ingest_document_to_rag("doc.txt", session) is True
    assert session.calls == [
        ("enable_rag", ["doc.txt"], {"embedding_model": "the-pc-embedder"})
    ]


def test_later_documents_are_added_to_the_same_index():
    session = _Session(rag_enabled=True)
    assert ingest_document_to_rag("doc2.txt", session) is True
    assert session.calls == [("add_document", "doc2.txt")]


@pytest.mark.parametrize(
    "reader, held", [("this_pc", True), ("amd", True), ("fireworks", False)]
)
def test_a_sent_document_the_library_has_follows_its_rule(
    monkeypatch, tmp_path, reader, held
):
    import hashlib

    monkeypatch.setattr(image_gate, "_runs_here", lambda *_a: False)
    kept, sent = tmp_path / "kept.pdf", tmp_path / "sent.pdf"
    for path in (kept, sent):
        path.write_bytes(b"scan")
    sha256 = hashlib.sha256(b"scan").hexdigest()
    entry = {"path": str(kept), "image_reader": reader, "sha256": sha256}
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files",
        lambda: {"complete": True, "files": [entry]},
    )
    left_out = []
    with library_rule(str(sent), left_out.append), reading_document(str(sent)):
        who = images_withheld_from("fireworks.vision")
        if who:
            image_left_unread()

    assert bool(who) is held
    assert [image.kind for image in left_out] == (["file_rule"] if held else [])


def test_any_other_document_is_read_as_before(monkeypatch, tmp_path):
    monkeypatch.setattr(image_gate, "_runs_here", lambda *_a: False)
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files",
        lambda: {"complete": True, "files": []},
    )
    sent = tmp_path / "sent.pdf"
    sent.write_bytes(b"scan")

    with library_rule(str(sent), pytest.fail):
        assert images_withheld_from("fireworks.vision") is None
