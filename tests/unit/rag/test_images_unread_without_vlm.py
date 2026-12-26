# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Images left unread while the vision model was down are read once it's back (#4799).

A PDF indexed without the vision model cached its text-only extraction for
good: every later index reused it, so charts and scans stayed unsearchable
until the cache was cleared, and nothing told the user.
"""

from __future__ import annotations

import contextvars
import hashlib
import io
import threading
from pathlib import Path
from unittest.mock import MagicMock, patch

import numpy as np
import pytest
from PIL import Image

pytest.importorskip("reportlab")

from reportlab.lib.utils import ImageReader  # noqa: E402
from reportlab.pdfgen import canvas  # noqa: E402

from gaia.rag.sdk import RAGSDK, RAGConfig  # noqa: E402

DIM = 8
REPORT = "Net revenue rose across the group this year. " * 12


def _vector(text: str) -> np.ndarray:
    seed = int.from_bytes(hashlib.sha256(text.encode("utf-8")).digest()[:4], "little")
    return np.random.default_rng(seed).random(DIM).astype("float32")


def _pdf(path: Path, *page_texts: str, picture: bool = True) -> Path:
    """One page per text, each with the same picture unless *picture* is False."""
    image = io.BytesIO()
    Image.new("RGB", (400, 300), "gray").save(image, format="PNG")
    c = canvas.Canvas(str(path), pagesize=(600, 800))
    for text in page_texts:
        lines = c.beginText(40, 760)
        lines.setFont("Helvetica", 8)
        for start in range(0, len(text), 100):
            lines.textLine(text[start : start + 100])
        c.drawText(lines)
        if picture:
            image.seek(0)
            c.drawImage(ImageReader(image), 40, 80, width=400, height=300)
        c.showPage()
    c.save()
    return path


def _vlm(up: bool) -> MagicMock:
    vlm = MagicMock()
    vlm.check_availability.return_value = up
    vlm.extract_from_page_images.side_effect = lambda images, page_num: [
        {
            "image_num": 1,
            "text": f"chart on page {page_num}",
            "dimensions": "1x1",
            "size_kb": 1,
        }
    ]
    return vlm


def _sdk(tmp_path: Path) -> RAGSDK:
    with patch("gaia.rag.sdk.AgentSDK"):
        sdk = RAGSDK(
            RAGConfig(
                cache_dir=str(tmp_path / "cache"),
                allowed_paths=[str(tmp_path)],
                vlm_model="vision-model",
            )
        )
    sdk._load_embedder = lambda: None
    sdk._encode_texts = lambda texts, **kw: (
        np.stack([_vector(t) for t in texts]) if texts else np.zeros((0, DIM))
    )
    sdk._get_hmac_key = lambda: b"test-index-key" * 3
    return sdk


def _index(
    tmp_path: Path, pdf: Path, vlm: MagicMock, sdk: RAGSDK | None = None
) -> tuple[dict, RAGSDK]:
    """Index *pdf*, in a fresh SDK sharing one cache (a new session) unless given one."""
    sdk = sdk or _sdk(tmp_path)
    with (
        patch("gaia.llm.VLMClient", return_value=vlm),
        patch("gaia.rag.sdk.resident_vision_model", return_value="vision-model"),
    ):
        result = sdk.index_document(str(pdf))
    assert result["success"], result
    return result, sdk


def test_the_index_result_says_which_images_went_unread(tmp_path):
    pdf = _pdf(tmp_path / "q3.pdf", REPORT, "Figure 1")

    result, _ = _index(tmp_path, pdf, _vlm(up=False))

    # Page 1 has enough text that its picture would be skipped anyway.
    assert result["unread_image_pages"] == 1
    assert "1 page(s) was not read" in result["unread_images_note"]
    assert "vision-model" in result["unread_images_note"]


def test_once_the_vision_model_is_up_the_cached_file_is_read_again(tmp_path):
    pdf = _pdf(tmp_path / "q3.pdf", REPORT, "Figure 1")
    _index(tmp_path, pdf, _vlm(up=False))

    vlm = _vlm(up=True)
    result, sdk = _index(tmp_path, pdf, vlm)

    assert not result.get("from_cache")
    assert "unread_image_pages" not in result
    assert any("chart on page 2" in chunk for chunk in sdk.chunks)

    # The new cache holds the image text, so the next session just loads it.
    again = _vlm(up=True)
    result, sdk = _index(tmp_path, pdf, again)
    assert result["from_cache"]
    again.check_availability.assert_not_called()
    assert any("chart on page 2" in chunk for chunk in sdk.chunks)


def test_in_the_same_session_indexing_again_reads_the_images(tmp_path):
    pdf = _pdf(tmp_path / "q3.pdf", REPORT, "Figure 1")
    _, sdk = _index(tmp_path, pdf, _vlm(up=False))

    result, sdk = _index(tmp_path, pdf, _vlm(up=True), sdk)

    assert not result.get("already_indexed")
    assert result["reindexed"]
    assert "unread_image_pages" not in result
    assert any("chart on page 2" in chunk for chunk in sdk.chunks)
    # The old text was replaced, not left beside the new.
    assert len(sdk.indexed_files) == 1
    assert len(sdk.chunks) == len(sdk.file_to_chunk_indices[str(pdf.absolute())])


def test_in_the_same_session_with_the_model_still_down_it_stays_indexed(tmp_path):
    pdf = _pdf(tmp_path / "q3.pdf", REPORT, "Figure 1")
    _, sdk = _index(tmp_path, pdf, _vlm(up=False))

    vlm = _vlm(up=False)
    result, _ = _index(tmp_path, pdf, vlm, sdk)

    assert result["already_indexed"]
    vlm.extract_from_page_images.assert_not_called()


def test_while_the_vision_model_is_still_down_the_cache_is_used_and_still_flagged(
    tmp_path,
):
    pdf = _pdf(tmp_path / "q3.pdf", REPORT, "Figure 1")
    _index(tmp_path, pdf, _vlm(up=False))

    vlm = _vlm(up=False)
    result, _ = _index(tmp_path, pdf, vlm)

    assert result["from_cache"]
    assert result["unread_image_pages"] == 1
    vlm.extract_from_page_images.assert_not_called()


def test_a_file_with_no_unread_images_is_not_read_again(tmp_path):
    pdf = _pdf(tmp_path / "plain.pdf", REPORT, picture=False)
    first, _ = _index(tmp_path, pdf, _vlm(up=False))
    assert "unread_image_pages" not in first

    vlm = _vlm(up=True)
    result, _ = _index(tmp_path, pdf, vlm)

    assert result["from_cache"]
    vlm.check_availability.assert_not_called()


def test_with_images_turned_off_nothing_is_flagged_or_read_again(tmp_path):
    pdf = _pdf(tmp_path / "q3.pdf", REPORT, "Figure 1")
    with patch("gaia.rag.sdk.AgentSDK"):
        sdk = RAGSDK(
            RAGConfig(
                cache_dir=str(tmp_path / "cache"),
                allowed_paths=[str(tmp_path)],
                vlm_model="vision-model",
                use_vlm=False,
            )
        )
    with patch("gaia.llm.VLMClient", return_value=_vlm(up=True)):
        _text, _pages, metadata = sdk._extract_text_from_pdf(str(pdf))

    assert metadata["unread_image_pages"] == 0
    assert sdk._images_readable_now(metadata) is False


def test_a_powerpoint_keeps_its_unread_count_in_the_cache_record(tmp_path):
    deck = tmp_path / "deck.pptx"
    deck.write_bytes(b"stub")
    with patch("gaia.rag.sdk.AgentSDK"):
        sdk = RAGSDK(
            RAGConfig(cache_dir=str(tmp_path / "cache"), allowed_paths=[str(tmp_path)])
        )
    extracted = {
        "vlm_slides": 0,
        "total_images": 0,
        "vlm_checked": True,
        "vlm_available": False,
        "unread_image_pages": 3,
    }
    with patch.object(
        sdk, "_extract_text_from_pptx", return_value=("[Page 1] Agenda", 3, extracted)
    ):
        _text, metadata = sdk._extract_text_from_file(str(deck))

    assert metadata["vlm_available"] is False
    assert metadata["unread_image_pages"] == 3


# ── A turn started on a phone, with a cloud model reading images ───────────


@pytest.fixture
def off_the_pc(monkeypatch):
    import gaia.llm.image_gate as gate_mod

    monkeypatch.setattr(gate_mod, "_runs_here", lambda _m, _url: False)
    monkeypatch.setattr(gate_mod, "_provider_of", lambda _m: "Fireworks AI")


def _cloud_vlm() -> MagicMock:
    vlm = _vlm(up=True)
    vlm.vlm_model = "vision-model"
    return vlm


def test_without_a_yes_pages_stay_unread_and_a_later_pc_turn_reads_them(
    tmp_path, off_the_pc
):
    from gaia.llm.image_gate import ImageGate, image_gate

    pdf = _pdf(tmp_path / "q3.pdf", REPORT, "Figure 1")
    for _ in range(2):  # the second turn uses the cache and still says so
        vlm = _cloud_vlm()
        with image_gate(ImageGate()):
            result, _sdk_used = _index(tmp_path, pdf, vlm)
        vlm.extract_from_page_images.assert_not_called()
        assert result["unread_image_pages"] == 1
        assert "Fireworks AI" in result["unread_images_note"]
        assert "on the PC" in result["unread_images_note"]
    assert result["from_cache"]

    result, sdk = _index(tmp_path, pdf, _cloud_vlm())
    assert "unread_image_pages" not in result
    assert any("chart on page 2" in chunk for chunk in sdk.chunks)


def test_with_a_yes_pages_are_read(tmp_path, off_the_pc):
    from gaia.llm.image_gate import ImageGate, image_gate

    pdf = _pdf(tmp_path / "q3.pdf", REPORT, "Figure 1")
    with image_gate(ImageGate("vision-model")):
        result, sdk = _index(tmp_path, pdf, _cloud_vlm())
    assert "unread_image_pages" not in result
    assert any("chart on page 2" in chunk for chunk in sdk.chunks)


def test_an_image_file_is_not_indexed_without_a_yes(tmp_path, off_the_pc):
    from gaia.llm.image_gate import ImageGate, image_gate

    picture = tmp_path / "scan.png"
    Image.new("RGB", (64, 64), "gray").save(picture)
    vlm = _cloud_vlm()
    sdk = _sdk(tmp_path)
    with (
        patch("gaia.llm.VLMClient", return_value=vlm),
        patch("gaia.llm.vlm_client.VLMClient", return_value=vlm),
        patch("gaia.rag.sdk.resident_vision_model", return_value="vision-model"),
        image_gate(ImageGate()),
    ):
        result = sdk.index_document(str(picture))
    assert not result["success"]
    assert "Fireworks AI" in result["error"]
    vlm.extract_from_page_images.assert_not_called()


# ── Indexing that outlives the turn that allowed it ────────────────────────


def _nothing(_gate):
    pass


def _stop(gate):
    gate.end()


def _end_session(gate):
    gate.follow(choice=lambda: None, ended=lambda: True)


def _change(setting):
    def _save(_gate):
        from gaia.config import GaiaConfig

        GaiaConfig.save_keys({setting: "another-cloud-model"})

    _save.__name__ = f"_change_{setting}"
    return _save


@pytest.mark.parametrize(
    "event, pages_sent",
    [
        (_nothing, 3),
        (_stop, 1),
        (_end_session, 1),
        (_change("vision_model"), 1),
        (_change("last_model"), 1),
    ],
    ids=lambda v: getattr(v, "__name__", None),
)
@pytest.mark.parametrize("kind", ["pdf", "pptx"])
def test_a_yes_is_checked_before_each_page_goes_out(
    tmp_path, off_the_pc, kind, event, pages_sent
):
    """*event* comes while page 1 is with the model, after the reply has ended."""
    from gaia.agents.tools.rag_tools import _index_within_budget
    from gaia.llm.image_gate import ImageGate, image_gate
    from gaia.llm.vlm_client import VLMClient

    if kind == "pdf":
        document = _pdf(tmp_path / "scan.pdf", "Figure 1", "Figure 2", "Figure 3")
    else:
        document = _deck(tmp_path / "deck.pptx", 3)
    sending, resume = threading.Event(), threading.Event()
    sent = []

    def _read(**_kwargs):
        sent.append(1)
        sending.set()
        assert resume.wait(30)
        return {"choices": [{"message": {"content": f"chart {len(sent)}"}}]}

    vlm = VLMClient(vlm_model="vision-model", base_url="http://127.0.0.1:1/api/v1")
    vlm.check_availability = lambda: True
    vlm._vlm_catalog_checked = True
    vlm.client = MagicMock()
    vlm.client.chat_completions.side_effect = _read
    sdk = _sdk(tmp_path)
    gate = ImageGate("vision-model")
    with (
        patch("gaia.llm.VLMClient", return_value=vlm),
        patch("gaia.rag.sdk.resident_vision_model", return_value="vision-model"),
    ):
        with image_gate(gate):
            result, job = _index_within_budget(sdk, str(document), budget=0.01)
        assert result is None, "the reply ended first"
        assert sending.wait(30)
        event(gate)
        resume.set()
        assert job.done.wait(60)
        assert job.error is None and job.result["success"], job.result
        assert len(sent) == pages_sent
        unread = 3 - pages_sent
        assert job.result.get("unread_image_pages", 0) == unread
        if not unread:
            return
        assert "Fireworks AI" in job.result["unread_images_note"]

        sent.clear()
        with image_gate(ImageGate("vision-model")):
            again = sdk.index_document(str(document))
        assert again["success"] and "unread_image_pages" not in again
        assert len(sent) == 3


def _deck(path: Path, slides: int) -> Path:
    pptx = pytest.importorskip("pptx")
    deck = pptx.Presentation()
    for number in range(slides):
        picture = io.BytesIO()
        Image.new("RGB", (400, 300), (number * 40, 90, 90)).save(picture, format="PNG")
        picture.seek(0)
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        slide.shapes.add_picture(picture, 0, 0)
    deck.save(str(path))
    return path


class _Reader:
    """A cloud reader that holds each document's first page until told to go on."""

    def __init__(self):
        from gaia.llm.vlm_client import VLMClient

        self.sent = {}
        self.first_page = {}
        self.resume = threading.Event()
        self.vlm = VLMClient(
            vlm_model="vision-model", base_url="http://127.0.0.1:1/api/v1"
        )
        self.vlm.check_availability = lambda: True
        self.vlm._vlm_catalog_checked = True
        self.vlm.client = MagicMock()
        self.vlm.client.chat_completions.side_effect = self._read

    def started(self, thread):
        return self.first_page.setdefault(thread, threading.Event())

    def _read(self, **_kwargs):
        name = threading.current_thread().name
        self.sent[name] = self.sent.get(name, 0) + 1
        self.started(name).set()
        assert self.resume.wait(30)
        return {"choices": [{"message": {"content": "chart"}}]}

    def __enter__(self):
        self._patches = [
            patch("gaia.llm.VLMClient", return_value=self.vlm),
            patch("gaia.rag.sdk.resident_vision_model", return_value="vision-model"),
        ]
        for each in self._patches:
            each.start()
        return self

    def __exit__(self, *_exc):
        self.resume.set()
        for each in self._patches:
            each.stop()


def _background(name, work):
    """Run *work* as a job the turn left behind: on a thread that keeps its gate."""
    ctx = contextvars.copy_context()
    thread = threading.Thread(target=lambda: ctx.run(work), name=name, daemon=True)
    thread.start()
    return thread


def _read_again_with_a_new_yes(sdk, document):
    from gaia.llm.image_gate import ImageGate, image_gate

    with image_gate(ImageGate("vision-model")):
        again = sdk.index_document(str(document))
    assert again["success"] and "unread_image_pages" not in again


def test_after_the_reply_the_next_document_in_line_sends_nothing(tmp_path, off_the_pc):
    from gaia.llm.image_gate import ImageGate, image_gate

    first = _pdf(tmp_path / "a.pdf", "Figure 1", "Figure 2")
    second = _pdf(tmp_path / "b.pdf", "Figure 3", "Figure 4", "Figure 5")
    sdk, gate, results = _sdk(tmp_path), ImageGate("vision-model"), []

    with _Reader() as reader:
        with image_gate(gate):
            job = _background(
                "job",
                lambda: results.extend(
                    sdk.index_document(str(d)) for d in (first, second)
                ),
            )
        assert reader.started("job").wait(30)
        gate.reply_over()
        reader.resume.set()
        job.join(60)
        assert reader.sent == {"job": 2}, "only the first document's two pages"
        assert [r.get("unread_image_pages", 0) for r in results] == [0, 3]
        assert "Fireworks AI" in results[1]["unread_images_note"]
        _read_again_with_a_new_yes(sdk, second)


def test_after_the_reply_only_the_document_started_first_is_finished(
    tmp_path, off_the_pc
):
    from gaia.llm.image_gate import ImageGate, image_gate

    gate, results, jobs, sdks = ImageGate("vision-model"), {}, [], {}

    def _index_one(name, document):
        results[name] = sdks[name].index_document(str(document))

    with _Reader() as reader:
        for name in ("first", "second"):
            home = tmp_path / name
            home.mkdir()
            document = _pdf(home / "scan.pdf", "Figure 1", "Figure 2", "Figure 3")
            sdks[name] = _sdk(home)
            with image_gate(gate):
                jobs.append(
                    _background(name, lambda n=name, d=document: _index_one(n, d))
                )
            assert reader.started(name).wait(30)
        gate.reply_over()
        reader.resume.set()
        for job in jobs:
            job.join(60)
        assert reader.sent == {"first": 3, "second": 1}
        assert "unread_image_pages" not in results["first"]
        assert results["second"]["unread_image_pages"] == 2
        _read_again_with_a_new_yes(sdks["second"], tmp_path / "second" / "scan.pdf")


@pytest.mark.parametrize("from_phone, files", [(True, 1), (False, 2)])
def test_a_folder_past_its_time_limit_goes_on_only_in_a_turn_from_the_pc(
    tmp_path, off_the_pc, from_phone, files
):
    from gaia.agents.base.agent import Agent, ToolExecutionTimeout
    from gaia.agents.base.tools import _TOOL_REGISTRY
    from gaia.agents.tools.rag_tools import RAGToolsMixin
    from gaia.llm.image_gate import ImageGate, image_gate

    folder = tmp_path / "scans"
    folder.mkdir()
    for name in ("a.pdf", "b.pdf"):
        _pdf(folder / name, "Figure 1", "Figure 2")
    sdk = _sdk(tmp_path)

    class _Host(RAGToolsMixin):
        rag = sdk
        indexed_files = set()
        current_session = None
        max_chunks = 5
        rebuild_system_prompt = MagicMock()

    _Host().register_rag_tools()
    index_directory = _TOOL_REGISTRY["index_directory"]["function"]
    done = threading.Event()

    def _folder(**kwargs):
        try:
            return index_directory(**kwargs)
        finally:
            done.set()

    class _Bounded(Agent):
        def __init__(self):  # only its time limit is under test
            pass

        def _register_tools(self):
            pass

        def _bounded_tool_timeout(self, *_a):
            return 3.0

    gate = ImageGate("vision-model") if from_phone else None
    with _Reader() as reader:
        with image_gate(gate), pytest.raises(ToolExecutionTimeout):
            _Bounded()._call_tool_bounded(
                _folder, {"directory_path": str(folder)}, "index_directory"
            )
        if from_phone:
            gate.reply_over()
        reader.resume.set()
        assert done.wait(60)
        assert sum(reader.sent.values()) == 2 * files, "two pages in each file"
        assert len(sdk.indexed_files) == files
        assert _Host.rebuild_system_prompt.called


def test_an_image_file_after_a_yes_ended_says_there_was_no_permission(
    tmp_path, off_the_pc
):
    from gaia.llm.image_gate import ImageGate, image_gate

    picture = tmp_path / "scan.png"
    Image.new("RGB", (64, 64), "gray").save(picture)
    vlm = _cloud_vlm()
    gate = ImageGate("vision-model")
    gate.reply_over()
    with (
        patch("gaia.llm.VLMClient", return_value=vlm),
        patch("gaia.llm.vlm_client.VLMClient", return_value=vlm),
        patch("gaia.rag.sdk.resident_vision_model", return_value="vision-model"),
        image_gate(gate),
    ):
        result = _sdk(tmp_path).index_document(str(picture))
    assert not result["success"]
    assert (
        "it would go to Fireworks AI, and nobody has agreed to that" in result["error"]
    )
    assert "nobody allowed" not in result["error"]
    vlm.extract_from_page_images.assert_not_called()
