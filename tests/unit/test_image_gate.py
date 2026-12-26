# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""In a turn started on a phone, no image reaches a model off the PC without a yes."""

from __future__ import annotations

import contextvars
import io
import json
import re
import threading
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from PIL import Image

import gaia.llm.image_gate as gate_mod
import gaia.llm.lemonade_client as lemonade_client
from gaia.agents.base.call_risk import IMAGE_READER_ARG, NEEDS_PERSON_ARG
from gaia.config import GaiaConfig
from gaia.llm.image_gate import (
    FILE_RULE,
    MAYBE,
    NOT_PICKED,
    ImageGate,
    JoinableGate,
    PersonGate,
    UnreadImage,
    both_gates,
    current_gate,
    gates_held,
    hold_gates,
    image_gate,
    image_left_unread,
    images_withheld_from,
    own_reading_gate,
    reading_document,
    run_gate,
    text_withheld_from,
    unattended_gate,
)
from gaia.llm.lemonade_client import DEFAULT_MODEL_NAME, LemonadeClientError
from gaia.llm.vlm_client import ImageNotAllowedError, VLMClient
from gaia.ui.sse_handler import SSEOutputHandler
from gaia.ui.sse_translation import CanonicalTranslator
from gaia.vlm.mixin import VLMToolsMixin

CLOUD = "fireworks.qwen3-vl"
OTHER = "amd.gemma-vision"
ROUTER = "some-router"


@pytest.fixture(autouse=True)
def _places(monkeypatch):
    """Only the default model runs here; no model list is read."""
    monkeypatch.setattr(gate_mod, "_runs_here", lambda m, _url: m == DEFAULT_MODEL_NAME)


REAL_RUNS_HERE = gate_mod._runs_here


def _png() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (32, 32), "gray").save(out, format="PNG")
    return out.getvalue()


def _reader(model: str) -> VLMClient:
    reader = VLMClient(vlm_model=model, base_url="http://127.0.0.1:1/api/v1")
    reader._vlm_catalog_checked = True
    reader.client = MagicMock()
    reader.client.chat_completions.return_value = {
        "choices": [{"message": {"content": "APPLE"}}]
    }
    return reader


# ── At the moment of sending ───────────────────────────────────────────────


@pytest.mark.parametrize("model", [CLOUD, ROUTER, DEFAULT_MODEL_NAME])
def test_a_turn_with_no_gate_sends_as_before(model):
    reader = _reader(model)
    assert reader.extract_from_image(_png()) == "APPLE"
    assert reader.client.chat_completions.call_count == 1


@pytest.mark.parametrize(
    "model, who", [(CLOUD, "Fireworks AI"), (ROUTER, "can't place")]
)
def test_a_gated_turn_sends_nothing_off_the_pc(model, who):
    reader = _reader(model)
    with image_gate(ImageGate()), pytest.raises(ImageNotAllowedError, match=who):
        reader.extract_from_image(_png())
    reader.client.chat_completions.assert_not_called()


def test_a_local_or_already_agreed_model_is_read():
    for model, gate in [
        (DEFAULT_MODEL_NAME, ImageGate()),
        (CLOUD, ImageGate(CLOUD)),
        (CLOUD, ImageGate(agreed=lambda m: m == CLOUD)),
    ]:
        with image_gate(gate):
            assert _reader(model).extract_from_image(_png()) == "APPLE"


def test_the_gate_reaches_a_thread_that_copies_the_context_and_ends_with_the_turn():
    seen = []
    with image_gate(ImageGate()):
        ctx = contextvars.copy_context()
        worker = threading.Thread(
            target=lambda: ctx.run(lambda: seen.append(images_withheld_from(CLOUD)))
        )
        worker.start()
        worker.join()
    assert seen == ["Fireworks AI"]
    assert images_withheld_from(CLOUD) is None


def test_only_known_modules_build_image_messages():
    """A new sender must pass the gate too: add it there, then here."""
    root = Path(gate_mod.__file__).resolve().parents[1]
    senders = {
        p.relative_to(root).as_posix()
        for p in root.rglob("*.py")
        if re.search(r"[\"']image_url[\"']\s*:", p.read_text(encoding="utf-8"))
    }
    assert senders == {"llm/vlm_client.py", "installer/init_command.py"}


_LOCAL = {"id": DEFAULT_MODEL_NAME, "recipe": "llamacpp"}


@pytest.mark.parametrize(
    "model, entries, asks",
    [
        (DEFAULT_MODEL_NAME, [_LOCAL], False),
        ("my-own-vlm", [{"id": "user.my-own-vlm", "recipe": "llamacpp"}], False),
        # A proxy such as LiteLLM lists names, not where they run.
        (DEFAULT_MODEL_NAME, [{"id": DEFAULT_MODEL_NAME, "object": "model"}], True),
        (DEFAULT_MODEL_NAME, [{**_LOCAL, "cloud_provider": "venice"}], True),
        (DEFAULT_MODEL_NAME, [{**_LOCAL, "recipe": "collection.router"}], True),
        (DEFAULT_MODEL_NAME, [], True),
        (DEFAULT_MODEL_NAME, None, True),
        (DEFAULT_MODEL_NAME, LemonadeClientError("connection refused"), True),
    ],
)
def test_only_the_model_list_proves_a_model_runs_here(
    monkeypatch, model, entries, asks
):
    """Not an address on this PC, nor an id GAIA declares."""
    read = []

    class _Server:
        def __init__(self, base_url=None, **_kw):
            read.append(base_url)

        def list_models(self, show_all=False):
            if isinstance(entries, Exception):
                raise entries
            return {"data": entries}

    monkeypatch.setattr(gate_mod, "_runs_here", REAL_RUNS_HERE)
    monkeypatch.setattr(lemonade_client, "LemonadeClient", _Server)
    here = "http://127.0.0.1:4000/v1"
    gate = ImageGate()
    for _ in range(2):
        assert (gate.withheld_from(model, here) is not None) is asks
    assert set(read) == {here}, "the list of the server the image goes through"
    if not asks:
        assert len(read) == 1, "read once a turn"


# ── The image tools ask ────────────────────────────────────────────────────


class _Agent(VLMToolsMixin):
    def __init__(self, console, reader):
        self.console = console
        self.vlm_model = reader.vlm_model
        self.reader = reader

    def _image_reader(self):
        return self.reader


class _Answers:
    """A console with a person at it, who gives *answer*."""

    asks_past_preapproval = True
    answers_confirmations = True
    background_mode = False

    def __init__(self, answer, timed_out=False):
        self.answer = answer
        self.timed_out = timed_out
        self.asked: list = []

    def confirm_tool_execution(self, tool, args):
        self.asked.append((tool, args))
        return self.answer

    def confirmation_timed_out(self, _tool):
        return self.timed_out

    def confirmation_unattended(self, _tool):
        return False


@pytest.fixture
def picture(tmp_path):
    path = tmp_path / "a.png"
    path.write_bytes(_png())
    return str(path)


def test_a_yes_covers_that_model_for_the_rest_of_the_turn(picture):
    console = _Answers(True)
    agent = _Agent(console, _reader(CLOUD))
    with image_gate(ImageGate()):
        assert agent._answer_question_about_image(picture, "word?")["answer"] == "APPLE"
        assert agent._analyze_image(picture)["status"] == "success"
        assert len(console.asked) == 1
        agent.reader = _reader(OTHER)
        agent._analyze_image(picture)
    assert len(console.asked) == 2, "another model is another question"
    tool, args = console.asked[0]
    assert tool == "send_image_to_cloud"
    assert args[NEEDS_PERSON_ARG] is True
    assert args[IMAGE_READER_ARG] == "Fireworks AI"
    assert (args["path"], args["question"]) == (picture, "word?")
    with image_gate(ImageGate()):
        agent._analyze_image(picture)
    assert len(console.asked) == 3, "the next turn asks again"


@pytest.mark.parametrize(
    "console, said",
    [
        (_Answers(False), "The user said no"),
        (_Answers(False, timed_out=True), "Nobody allowed"),
        (None, "Nobody allowed"),
    ],
)
def test_without_a_yes_nothing_is_sent_and_it_is_asked_once(picture, console, said):
    agent = _Agent(console, _reader(CLOUD))
    with image_gate(ImageGate()):
        results = [agent._analyze_image(picture) for _ in range(2)]
    for result in results:
        assert result["status"] == "error"
        assert said in result["error"] and "Fireworks AI" in result["error"]
    assert console is None or len(console.asked) == 1
    agent.reader.client.chat_completions.assert_not_called()


@pytest.mark.parametrize("answer", [True, False])
def test_stop_during_the_question_or_just_after_a_yes_sends_nothing(picture, answer):
    class _Stops(_Answers):
        def confirm_tool_execution(self, tool, args):
            agent._cancel_event.set()
            return super().confirm_tool_execution(tool, args)

    agent = _Agent(_Stops(answer), _reader(CLOUD))
    agent._cancel_event = threading.Event()
    with image_gate(ImageGate()):
        result = agent._analyze_image(picture)
    assert result["status"] == "error" and "Stopped" in result["error"]
    agent.reader.client.chat_completions.assert_not_called()


@pytest.mark.parametrize("gate", [None, ImageGate(), ImageGate(CLOUD)])
def test_no_question_with_no_gate_a_local_model_or_an_earlier_yes(picture, gate):
    console = _Answers(False)
    model = CLOUD if gate is None or CLOUD in gate._allowed else DEFAULT_MODEL_NAME
    with image_gate(gate):
        result = _Agent(console, _reader(model))._analyze_image(picture)
    assert result["status"] == "success"
    assert console.asked == []


# ── Nothing but a person answers the card ──────────────────────────────────


def _preapprove(handler):
    handler.auto_approve_gated_tools = True


def _full_access(handler):
    # As the turn sets it: full access comes with pre-approval.
    handler.auto_approve_gated_tools = True
    handler.full_access = True


def _auto(handler):
    handler.auto_mode = True
    handler.auto_reviewer = MagicMock()


def _granted(handler):
    handler.call_is_granted = lambda *_a, **_k: True


# The app words the card from these exact lines (permissionTitles.core.test.ts).
_CARDS = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "image_consent_cases.json").read_text(
        encoding="utf-8"
    )
)["cards"]


@pytest.mark.parametrize("case", _CARDS, ids=lambda c: str(c["shown"]))
def test_the_card_is_worded_as_the_app_reads_it(picture, case):
    handler = SSEOutputHandler()
    handler.answers_confirmations = True
    handler.confirm_timeout_seconds = 0.1
    _Agent(handler, _reader(CLOUD))._send_answer(
        case["provider"], Path(picture), "word?"
    )
    events = []
    while not handler.event_queue.empty():
        events.append(handler.event_queue.get_nowait())
    [card] = [e for e in events if e and e["type"] == "permission_request"]
    assert card["summary"] == case["summary"]
    assert card["args"]["_risk_note"] == case["note"]


@pytest.mark.parametrize("setting", [_preapprove, _full_access, _auto, _granted])
def test_no_setting_answers_for_the_person(picture, setting):
    handler = SSEOutputHandler()
    handler.answers_confirmations = True
    handler.confirm_timeout_seconds = 0.6
    setting(handler)
    agent = _Agent(handler, _reader(CLOUD))
    with image_gate(ImageGate()):
        result = agent._answer_question_about_image(picture, "word?")
    assert "Nobody allowed" in result["error"]
    agent.reader.client.chat_completions.assert_not_called()
    events = []
    while not handler.event_queue.empty():
        events.append(handler.event_queue.get_nowait())
    [card] = [e for e in events if e and e["type"] == "permission_request"]
    assert card["summary"] == "Send this image to Fireworks AI?"
    assert card["needs_person"] is True
    assert "always_scope" not in card
    assert IMAGE_READER_ARG not in card["args"]

    [wire] = CanonicalTranslator(run_id="r", agent_id="gaia").translate(card)
    assert wire["action"] == "send_image_to_cloud"
    assert wire["summary"] == "Send this image to Fireworks AI?"
    assert wire["needs_person"] is True and "always_scope" not in wire
    assert wire["args"] == {"path": picture, "question": "word?"}
    assert "Fireworks AI gets this image" in wire["prompt_context"]["risk_note"]


def test_the_environment_switch_does_not_answer_it(picture, monkeypatch):
    monkeypatch.setattr(
        "gaia.agents.base.console.auto_approve_env_enabled", lambda: True
    )
    handler = SSEOutputHandler()
    handler.answers_confirmations = True
    handler.confirm_timeout_seconds = 0.6
    agent = _Agent(handler, _reader(CLOUD))
    with image_gate(ImageGate()):
        assert "Nobody allowed" in agent._analyze_image(picture)["error"]
    agent.reader.client.chat_completions.assert_not_called()


# ── When a yes ends ────────────────────────────────────────────────────────


def test_stop_ends_every_yes_but_not_reading_on_this_pc():
    gate = ImageGate(CLOUD, agreed=lambda _m: True)
    assert gate.withheld_from(CLOUD) is None
    gate.end()
    assert gate.withheld_from(CLOUD) == "Fireworks AI"
    assert gate.withheld_from(DEFAULT_MODEL_NAME) is None
    asked = []
    assert "stopped" in gate.ask(CLOUD, asked.append)
    assert asked == []


@pytest.mark.parametrize("setting", ["vision_model", "last_model", "default_model"])
@pytest.mark.parametrize(
    "gate", [lambda: ImageGate(CLOUD), lambda: ImageGate(agreed=lambda m: m == CLOUD)]
)
def test_a_changed_reader_ends_a_yes_for_good(gate, setting):
    gate = gate()
    assert gate.withheld_from(CLOUD) is None
    before = getattr(GaiaConfig.load(), setting)
    GaiaConfig.save_keys({setting: OTHER})
    assert gate.withheld_from(CLOUD) == "Fireworks AI"
    GaiaConfig.save_keys({setting: before})
    assert gate.withheld_from(CLOUD) == "Fireworks AI"
    assert gate.ask(CLOUD, lambda _who: True) is None
    assert gate.withheld_from(CLOUD) is None


def test_a_changed_chat_model_ends_a_yes():
    chat = ["a"]
    gate = ImageGate(CLOUD)
    gate.follow(choice=lambda: chat[0], ended=lambda: False)
    assert gate.withheld_from(CLOUD) is None
    chat[0] = "b"
    assert gate.withheld_from(CLOUD) == "Fireworks AI"


# ── Over a whole run ───────────────────────────────────────────────────────


def _pick(model):
    GaiaConfig.config_path().write_text(
        json.dumps({"vision_model": model}), encoding="utf-8"
    )


def test_an_unattended_run_sends_images_only_to_the_picked_model():
    with run_gate(unattended_gate()):
        assert images_withheld_from(DEFAULT_MODEL_NAME) is None
        assert images_withheld_from(CLOUD) == "Fireworks AI"
        _pick(CLOUD)
        assert images_withheld_from(CLOUD) is None
        assert images_withheld_from(OTHER) == "the AMD LLM Gateway"


def test_an_unattended_run_never_asks():
    gate = unattended_gate()
    why = gate.ask(CLOUD, lambda _who: pytest.fail("asked with nobody there"))
    assert why.startswith("Nobody allowed sending images to Fireworks AI")


def test_a_stopped_unattended_run_sends_no_more():
    _pick(CLOUD)
    stop = threading.Event()
    with run_gate(unattended_gate(stop.is_set)):
        assert images_withheld_from(CLOUD) is None
        stop.set()
        assert images_withheld_from(CLOUD) == "Fireworks AI"


def test_a_files_own_gate_cannot_widen_the_runs():
    """A library file added for a cloud reader is still not sent in such a run."""
    with run_gate(unattended_gate()), image_gate(ImageGate(allowed_model=CLOUD)):
        assert images_withheld_from(CLOUD) == "Fireworks AI"


def test_a_files_own_gate_still_keeps_its_text_here_in_a_run():
    with run_gate(unattended_gate()):
        assert text_withheld_from(CLOUD) is None
        with image_gate(own_reading_gate()):
            assert text_withheld_from(CLOUD) == "Fireworks AI"
            assert text_withheld_from(DEFAULT_MODEL_NAME) is None


def test_a_turn_from_the_pc_is_ungated_until_a_phone_joins():
    gate = JoinableGate(ended=lambda: False)
    with run_gate(gate):
        assert current_gate() is None and images_withheld_from(CLOUD) is None
        with image_gate(ImageGate(allowed_model=CLOUD)):
            gate.join(lambda _model: False)
            assert images_withheld_from(CLOUD) == "Fireworks AI"
        assert current_gate() is gate
        assert gate.ask(CLOUD, lambda _who: True) is None
        assert images_withheld_from(CLOUD) is None
        gate.end()
        assert images_withheld_from(CLOUD) == "Fireworks AI"


def test_the_joining_phones_own_yes_counts():
    gate = JoinableGate(ended=lambda: False)
    gate.join(lambda model: model == CLOUD)
    with run_gate(gate):
        assert images_withheld_from(CLOUD) is None
        assert images_withheld_from(OTHER) == "the AMD LLM Gateway"


def _joined_by(*phones):
    gate = JoinableGate(ended=lambda: False)
    for models in phones:
        gate.join(lambda model, models=models: model in models)
    return gate


@pytest.mark.parametrize(
    "first, second, allowed",
    [
        ({CLOUD}, set(), set()),
        (set(), {CLOUD}, set()),
        ({CLOUD, OTHER}, {OTHER}, {OTHER}),
        ({CLOUD}, {CLOUD, OTHER}, {CLOUD}),
    ],
)
def test_a_sent_yes_counts_only_if_every_phone_sent_it(first, second, allowed):
    gate = _joined_by(first, second)
    assert {m for m in (CLOUD, OTHER) if gate.withheld_from(m) is None} == allowed


def test_a_sent_yes_already_used_ends_when_a_phone_without_it_joins():
    gate = _joined_by({CLOUD})
    assert gate.withheld_from(CLOUD) is None
    gate.join(lambda _model: False)
    assert gate.withheld_from(CLOUD) == "Fireworks AI"


def test_a_yes_given_in_the_reply_covers_the_phones_that_join_later():
    gate = _joined_by(set())
    assert gate.ask(CLOUD, lambda _who: True) is None
    gate.join(lambda _model: False)
    assert gate.withheld_from(CLOUD) is None


def test_a_yes_that_lapsed_does_not_come_back_when_a_phone_joins():
    choice = ["a"]
    gate = _joined_by({CLOUD})
    gate.follow(choice=lambda: choice[0], ended=lambda: False)
    assert gate.withheld_from(CLOUD) is None
    choice[0] = "b"
    gate.join(lambda model: model == CLOUD)
    assert gate.withheld_from(CLOUD) == "Fireworks AI"


# ── A file's own rule inside a run ─────────────────────────────────────────


def _only_here():
    return ImageGate(standing=lambda _model: False)


def test_a_file_kept_on_this_pc_stays_there_in_a_run_that_may_send():
    _pick(CLOUD)
    with run_gate(unattended_gate()):
        assert images_withheld_from(CLOUD) is None
        with image_gate(_only_here()):
            assert images_withheld_from(CLOUD) == "Fireworks AI"
            assert images_withheld_from(DEFAULT_MODEL_NAME) is None
        assert images_withheld_from(CLOUD) is None


def test_a_phone_joining_never_opens_a_files_own_rule():
    gate = JoinableGate(ended=lambda: False)
    with run_gate(gate), image_gate(_only_here()):
        assert images_withheld_from(CLOUD) == "Fireworks AI"
        gate.join(lambda _model: True)
        assert images_withheld_from(CLOUD) == "Fireworks AI"


def test_a_yes_to_a_question_lifts_the_runs_rule_only():
    gate = JoinableGate(ended=lambda: False)
    gate.join(lambda _model: False)
    with run_gate(gate):
        assert gate.ask(CLOUD, lambda _who: True) is None
        assert images_withheld_from(CLOUD) is None
        with image_gate(_only_here()):
            assert images_withheld_from(CLOUD) == "Fireworks AI"


def _on_a_thread(gates, **how):
    out = []

    def work():
        assert images_withheld_from(CLOUD) is None
        with hold_gates(gates, **how):
            out.append(images_withheld_from(CLOUD))

    worker = threading.Thread(target=work)
    worker.start()
    worker.join(30)
    return out[0]


def test_both_rules_go_along_to_another_thread():
    _pick(CLOUD)
    with run_gate(unattended_gate()):
        assert _on_a_thread(gates_held()) is None
        with image_gate(_only_here()):
            assert _on_a_thread(gates_held()) == "Fireworks AI"


def test_work_that_outlives_the_run_can_leave_its_rule_behind():
    gate = unattended_gate()
    with run_gate(gate):
        gates = gates_held()
    assert _on_a_thread(gates, while_running=True) == "Fireworks AI"
    gate.run_over()
    assert _on_a_thread(gates, while_running=True) is None
    assert _on_a_thread(gates) == "Fireworks AI"


# ── What a run left out ────────────────────────────────────────────────────


def _told(gate):
    out = []
    gate.tell(out.append)
    return out


def test_a_document_is_noted_once_with_the_rule_that_held_it():
    _pick(CLOUD)
    gate = unattended_gate()
    told = _told(gate)
    with run_gate(gate), image_gate(_only_here()), reading_document("r.pdf"):
        assert not gate.in_doubt()
        for _page in range(3):
            assert images_withheld_from(CLOUD)
        assert gate.in_doubt()
        image_left_unread()
        image_left_unread()
        assert not gate.in_doubt()
    assert told == [UnreadImage(FILE_RULE, "r.pdf", "Fireworks AI")]


def test_a_document_that_lost_nothing_is_not_noted():
    gate = unattended_gate()
    told = _told(gate)
    with run_gate(gate), reading_document("r.pdf"):
        assert images_withheld_from(DEFAULT_MODEL_NAME) is None
        image_left_unread()
    assert told == []


def test_a_picture_is_noted_with_who_would_have_got_it():
    gate = unattended_gate()
    told = _told(gate)
    with run_gate(gate):
        image_left_unread("a.png", "Fireworks AI")
        image_left_unread("b.png", gate_mod.UNPLACED_READER)
    assert told == [
        UnreadImage(NOT_PICKED, "a.png", "Fireworks AI"),
        UnreadImage(NOT_PICKED, "b.png", None),
    ]


def test_a_run_that_ends_mid_document_says_images_may_be_missing():
    gate = unattended_gate()
    told = _told(gate)
    with run_gate(gate), reading_document("r.pdf"):
        assert images_withheld_from(CLOUD)
        gate.run_over()
        # Read on in the background: no longer this run's to report.
        image_left_unread()
    assert told == [UnreadImage(MAYBE)]


def test_a_persons_message_keeps_only_a_files_own_rule():
    noted = []
    gate = PersonGate()
    gate.tell(noted.append)
    with run_gate(gate):
        assert images_withheld_from(CLOUD) is None
        assert gate.ask(CLOUD, lambda _who: pytest.fail("no question here")) is None
        with image_gate(own_reading_gate()), reading_document("b.pdf"):
            assert images_withheld_from(CLOUD) == "Fireworks AI"
            image_left_unread()
        with image_gate(ImageGate(allowed_model=OTHER)), reading_document("c.pdf"):
            assert images_withheld_from(CLOUD) == "Fireworks AI"
            image_left_unread()
    assert [(image.kind, image.file) for image in noted] == [
        (NOT_PICKED, "b.pdf"),
        (FILE_RULE, "c.pdf"),
    ]


def test_both_gates_let_through_what_each_does():
    fireworks = ImageGate(allowed_model=CLOUD)
    either = ImageGate(standing=lambda _model: True, rule=MAYBE)
    assert both_gates(None, None) is None
    assert both_gates(fireworks, None) is fireworks
    assert both_gates(None, fireworks) is fireworks
    both = both_gates(fireworks, either)
    assert both.withheld_from(CLOUD) is None
    assert both.withheld_from(OTHER)
    assert both.withheld_from(DEFAULT_MODEL_NAME) is None
    assert both.rule == MAYBE
    assert both.text_withheld_from(CLOUD) is None
    assert both_gates(own_reading_gate(), either).text_withheld_from(CLOUD)


def test_nothing_is_noted_outside_a_gated_run():
    with image_gate(_only_here()), reading_document("r.pdf"):
        assert images_withheld_from(CLOUD)
        image_left_unread()
    gate = JoinableGate(ended=lambda: False)
    told = _told(gate)
    with run_gate(gate), image_gate(_only_here()), reading_document("r.pdf"):
        assert images_withheld_from(CLOUD)
        image_left_unread()
    assert told == []
