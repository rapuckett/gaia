# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""A phone is asked before an image leaves the PC, whichever program answers it.

A custom agent runs inside the Agent UI's own server; GAIA's flagship is relayed to
its own program. Every turn goes through the real route, and the console is the one
that path makes.
"""

from __future__ import annotations

import io
import json
import queue
import threading
import time
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import gaia.llm.image_gate as gate_mod
import gaia.llm.lemonade_client as lemonade_client
import gaia.ui._chat_helpers as helpers
from gaia.agents.base.agent import Agent, ToolExecutionTimeout
from gaia.agents.base.call_risk import NEEDS_PERSON_ARG, RISK_NOTE_ARG
from gaia.agents.base.person_approval import a_person_can_answer
from gaia.llm.image_gate import ImageGate, image_gate
from gaia.llm.vlm_client import VLMClient
from gaia.tool_cancellation import set_tool_cancel_event, tool_cancelled
from gaia.ui import permissions as session_permissions
from gaia.ui import server
from gaia.ui.sidecar import daemon_client
from gaia.ui.sse_handler import SSEOutputHandler
from gaia.vlm.mixin import VLMToolsMixin

from . import test_image_consent as relayed
from .device_scope import ALLOWED, PC, on_listener

CLOUD = "fireworks.qwen3-vl"
#: An agent the user added: it has no program of its own, so this server runs it.
HELPER = "picture-helper"
ASKED = "Send this image to Fireworks AI?"


class _Agent(VLMToolsMixin):
    """Reads one picture with a cloud model, twice, through the real image tool."""

    model_id = "M-GGUF"

    def __init__(self, picture, gate=None):
        self.picture = picture
        self.gate = gate
        self.console = None
        self.conversation_history = []
        self.indexed_files = set()
        self.results = []
        self.others = {}
        self.vlm_model = CLOUD
        self.reader = VLMClient(vlm_model=CLOUD, base_url="http://127.0.0.1:1/api/v1")
        self.reader._vlm_catalog_checked = True
        self.reader.client = MagicMock()
        self.reader.client.chat_completions.return_value = {
            "choices": [{"message": {"content": "APPLE"}}]
        }

    @property
    def sent(self):
        return self.reader.client.chat_completions.call_count

    def _image_reader(self):
        return self.reader

    def _register_tools(self):
        pass

    def close(self):
        pass

    def process_query(self, _message, **_kwargs):
        if self.gate is None:
            self._read()
        else:
            with image_gate(self.gate):
                self._read()
        self.others = {
            "anything": a_person_can_answer(self.console),
            "shell": self.console.confirm_tool_execution(
                "run_shell_command", {"command": "make", NEEDS_PERSON_ARG: True}
            ),
        }
        return {"result": "done"}

    def _read(self):
        self.results = [self._analyze_image(self.picture) for _ in range(2)]


@pytest.fixture
def picture(tmp_path):
    out = io.BytesIO()
    Image.new("RGB", (32, 32), "gray").save(out, format="PNG")
    path = tmp_path / "a.png"
    path.write_bytes(out.getvalue())
    return str(path)


@pytest.fixture(autouse=True)
def _host(monkeypatch):
    monkeypatch.setattr(gate_mod, "_runs_here", lambda *_a: False)
    monkeypatch.setattr(helpers, "_maybe_load_expected_model", lambda *a, **k: None)

    async def _no_title(**_kwargs):
        return None

    monkeypatch.setattr(helpers, "_maybe_update_session_title", _no_title)
    session_permissions.reset_all()
    helpers._agent_cache.clear()
    yield
    session_permissions.reset_all()
    helpers._agent_cache.clear()


def _in_process(monkeypatch, agent):
    """Serve *agent* from this process, as an agent the user added is."""
    entry = SimpleNamespace(is_sidecar=False, id=HELPER, name="Picture helper")
    registry = SimpleNamespace(
        get=lambda _id: entry,
        get_load_error=lambda _id: None,
        resolve_model=lambda _id: None,
        canonical_id=lambda agent_id: agent_id,
        create_agent=lambda _id, **_kwargs: agent,
    )
    monkeypatch.setattr(helpers, "_agent_registry", registry)


class _Chat:
    """One chat on a server that runs *agent* in process, or relays to it."""

    def __init__(self, monkeypatch, agent, serve=_in_process, agent_type=HELPER):
        self.app = server.create_app(db_path=":memory:")
        serve(monkeypatch, agent)
        self.agent = agent
        self.agent_type = agent_type
        self.pc = TestClient(self.app, client=PC)
        made = self.pc.post("/api/sessions", json={"agent_type": agent_type})
        self.sid = made.json()["id"]

    def turn(self, *, from_phone=True, answer=None, stream=True, after=0.0):
        """One turn; answers its question with *answer*, *after* seconds later."""
        client, sid, agent = self.pc, self.sid, self.agent
        if from_phone:
            phone = on_listener(self.app, ALLOWED)
            phone.state = self.app.state
            client = TestClient(phone, client=PC)
        sent_before = agent.sent
        replies = []
        body = {
            "session_id": sid,
            "message": "hi",
            "agent_type": self.agent_type,
            "stream": stream,
        }
        sender = threading.Thread(
            target=lambda: replies.append(client.post("/api/chat/send", json=body)),
            daemon=True,
        )
        sender.start()
        deadline = time.monotonic() + 60
        while sender.is_alive() and time.monotonic() < deadline:
            handler = helpers._active_sse_handlers.get(sid)
            confirm_id = getattr(handler, "_confirm_id", None) or getattr(
                handler, "_relay_confirm_id", None
            )
            if confirm_id and answer is not None:
                time.sleep(after)
                assert agent.sent == sent_before, "sent before the answer"
                verdict = client.post(
                    "/api/chat/confirm-tool",
                    json={
                        "session_id": sid,
                        "confirm_id": confirm_id,
                        "approved": answer,
                    },
                )
                assert verdict.status_code == 200, verdict.text
                answer = None
            time.sleep(0.02)
        assert not sender.is_alive(), "the turn never ended"
        [reply] = replies
        assert reply.status_code == 200, reply.text
        events = [
            json.loads(line[len("data: ") :])
            for line in reply.text.splitlines()
            if line.startswith("data: {")
        ]
        return [e for e in events if e.get("type") == "permission_request"]


def _send(monkeypatch, agent, *, mode=None, **turn):
    """One turn in a new chat; the permission cards it raised."""
    chat = _Chat(monkeypatch, agent)
    if mode:
        session_permissions.for_session(chat.sid).set_mode(mode)
    return chat.turn(**turn)


@pytest.mark.parametrize("mode", session_permissions.MODES)
def test_allow_sends_the_images_after_one_question(monkeypatch, picture, mode):
    agent = _Agent(picture)
    [card] = _send(monkeypatch, agent, answer=True, mode=mode)
    assert card["summary"] == ASKED
    assert card["needs_person"] is True and "always_scope" not in card
    assert [r["status"] for r in agent.results] == ["success", "success"]
    assert agent.sent == 2


def test_deny_sends_nothing_and_is_not_asked_twice(monkeypatch, picture):
    agent = _Agent(picture)
    [card] = _send(monkeypatch, agent, answer=False)
    assert card["summary"] == ASKED
    assert all("The user said no" in r["error"] for r in agent.results)
    assert agent.sent == 0


def test_no_answer_sends_nothing(monkeypatch, picture):
    monkeypatch.setattr(session_permissions, "CONFIRM_TIMEOUT_SECONDS", 0.6)
    agent = _Agent(picture)
    [card] = _send(monkeypatch, agent)
    assert card["summary"] == ASKED
    assert all("Nobody allowed" in r["error"] for r in agent.results)
    assert agent.sent == 0


@pytest.mark.parametrize("mode", session_permissions.MODES)
def test_only_the_image_question_is_answerable(monkeypatch, picture, mode):
    agent = _Agent(picture)
    assert len(_send(monkeypatch, agent, answer=True, mode=mode)) == 1
    assert agent.others == {"anything": False, "shell": False}


def test_a_turn_from_the_pc_is_as_before(monkeypatch, picture):
    agent = _Agent(picture)
    assert _send(monkeypatch, agent, from_phone=False) == []
    assert agent.sent == 2, "a turn started on the PC is not asked about images"
    assert agent.others == {"anything": False, "shell": False}


def test_a_turn_from_the_pc_cannot_be_asked_even_inside_a_gate(monkeypatch, picture):
    agent = _Agent(picture, gate=ImageGate())
    assert _send(monkeypatch, agent, from_phone=False) == []
    assert agent.sent == 0


def test_a_phone_turn_that_is_not_streamed_has_no_card_and_sends_nothing(
    monkeypatch, picture
):
    agent = _Agent(picture)
    monkeypatch.setattr(
        agent, "process_query", lambda *_a, **_k: agent._read() or {"result": "done"}
    )
    _send(monkeypatch, agent, stream=False)
    assert all("Nobody allowed" in r["error"] for r in agent.results)
    assert agent.sent == 0


def test_the_card_names_the_picture_and_what_is_asked_about_it(monkeypatch, picture):
    agent = _Agent(picture)
    monkeypatch.setattr(
        agent,
        "_read",
        lambda: agent.results.append(
            agent._answer_question_about_image(picture, "Which fruit is this?")
        ),
    )
    [card] = _send(monkeypatch, agent, answer=True)
    assert card["args"]["path"] == picture
    assert "Which fruit is this?" in card["args"]["question"]
    assert "Fireworks AI gets this image" in card["args"][RISK_NOTE_ARG]
    assert agent.sent == 1


def test_a_yes_on_the_phone_does_not_carry_into_the_next_replies(monkeypatch, picture):
    """The chat keeps its agent between turns; each phone reply asks again."""
    agent = _Agent(picture)
    chat = _Chat(monkeypatch, agent)
    assert len(chat.turn(answer=True)) == 1
    assert agent.sent == 2
    assert len(helpers._agent_cache) == 1, "the chat's agent was not kept"

    assert chat.turn(from_phone=False) == []
    assert agent.sent == 4, "a turn started on the PC is not asked about images"
    assert agent.others == {"anything": False, "shell": False}

    assert len(chat.turn(answer=False)) == 1
    assert agent.sent == 4
    assert all("The user said no" in r["error"] for r in agent.results)


# ── On the thread the agent runs its tools on ──────────────────────────────


class _Threaded(_Agent):
    """Runs the image tool as the agent loop does, under a time limit."""

    limit = 0.5

    def _bounded_tool_timeout(self, _name, _args):
        return self.limit

    def _call(self, tool):
        return Agent._call_tool_bounded(
            self, tool, {"image_path": self.picture}, "analyze_image"
        )

    def _read(self):
        self.results = [self._call(self._analyze_image)]


@pytest.mark.parametrize("answer, sent", [(True, 1), (False, 0)], ids=["allow", "deny"])
def test_the_time_limit_waits_for_the_answer(monkeypatch, picture, answer, sent):
    agent = _Threaded(picture)
    [card] = _send(monkeypatch, agent, answer=answer, after=1.5)
    assert card["summary"] == ASKED
    assert agent.results[0]["status"] == ("success" if answer else "error")
    assert agent.sent == sent


class _Overrun(_Threaded):
    """Its tool reaches the image only after the agent stopped waiting for it."""

    def _read(self):
        done = threading.Event()

        def late(image_path):
            while not tool_cancelled():
                time.sleep(0.02)
            try:
                self.results = [self._analyze_image(image_path)]
            finally:
                done.set()

        with pytest.raises(ToolExecutionTimeout):
            self._call(late)
        assert done.wait(20)


@pytest.mark.parametrize("from_phone", [True, False], ids=["phone", "pc"])
def test_a_tool_past_its_time_limit_asks_nothing_and_sends_nothing(
    monkeypatch, picture, from_phone
):
    agent = _Overrun(picture)
    assert _send(monkeypatch, agent, from_phone=from_phone, answer=True) == []
    assert agent.sent == 0
    assert "no longer waiting" in agent.results[0]["error"]


def test_a_yes_after_the_agent_stopped_waiting_sends_nothing(picture):
    agent = _Agent(picture)
    agent.console = SSEOutputHandler()
    agent.console.asks_about_images = True
    gave_up = threading.Event()
    results = []

    def tool():
        set_tool_cancel_event(gave_up)
        with image_gate(ImageGate()):
            results.append(agent._analyze_image(picture))

    worker = threading.Thread(target=tool, daemon=True)
    worker.start()
    deadline = time.monotonic() + 5
    while agent.console._confirm_id is None and time.monotonic() < deadline:
        time.sleep(0.01)
    gave_up.set()
    agent.console.resolve_tool_confirmation(True, confirm_id=agent.console._confirm_id)
    worker.join(5)
    assert results[0]["status"] == "error"
    assert agent.sent == 0


def test_a_yes_to_a_newer_prompt_does_not_send_the_image(picture):
    agent = _Agent(picture)
    console = agent.console = SSEOutputHandler()
    console.asks_about_images = True
    results, shell = [], []

    def tool():
        with image_gate(ImageGate()):
            results.append(agent._analyze_image(picture))

    def opened(old=None):
        deadline = time.monotonic() + 5
        while console._confirm_id in (None, old) and time.monotonic() < deadline:
            time.sleep(0.01)
        return console._confirm_id

    image = threading.Thread(target=tool, daemon=True)
    image.start()
    first = opened()
    other = threading.Thread(
        target=lambda: shell.append(
            console.confirm_tool_execution("run_shell_command", {"command": "make"})
        ),
        daemon=True,
    )
    other.start()
    console.resolve_tool_confirmation(True, confirm_id=opened(first))
    image.join(5)
    other.join(5)
    assert shell == [True]
    assert "Nobody allowed" in results[0]["error"]
    assert agent.sent == 0


# ── Relayed to GAIA's own program ──────────────────────────────────────────


class _Program(relayed._Proxy):
    """gaiacpp's side of a turn: it asks when its query says to, and reads two
    pictures on a yes."""

    def __init__(self):
        super().__init__(relayed.ASKS)
        self.sent = 0
        self.answers = queue.Queue()

    def query_stream(self, body, read_timeout, on_response):
        self.bodies.append(body)
        on_response(SimpleNamespace(close=lambda: None))
        consent = body.get("image_consent")
        reads = consent is None or consent["allowed_model"] == body["vision_model"]
        if not reads:
            yield {
                "type": "needs_confirmation",
                "action": "send_image_to_cloud",
                "run_id": body["run_id"],
                "summary": f"Send this image to {consent['provider_name']}?",
                "confirm_id": f"c-{len(self.bodies)}",
                "args": {"path": "/shots/a.png"},
            }
            reads = self.answers.get(timeout=30) == "allow"
        self.sent += 2 if reads else 0
        yield {"type": "final", "answer": "done"}

    def tool_decision(self, run_id, decision, confirm_id):
        self.answers.put(decision)
        return super().tool_decision(run_id, decision, confirm_id)

    @property
    def told(self):
        return [decision for _run, decision, _id in self.decisions]


def _relayed_to(monkeypatch, program):
    """Serve GAIA through *program*, with a cloud model picked to read images."""
    relayed._configure(vision_model=CLOUD)
    monkeypatch.setattr(lemonade_client, "LemonadeClient", relayed._Lemonade)
    handle = SimpleNamespace(
        api_version="2.27", program="gaiacpp", proxy=lambda: program
    )
    monkeypatch.setattr(daemon_client, "acquire_handle", lambda _id: handle)
    monkeypatch.setattr("gaia.ui.sidecar.grants.reconcile", lambda *_a, **_k: None)
    monkeypatch.setattr(helpers, "_replay_cloud_key_for_relay", lambda *_a: True)
    monkeypatch.setattr(helpers, "_load_for_sidecar_turn", lambda *_a: None)
    entry = SimpleNamespace(is_sidecar=True, id="gaia", name="GAIA")
    registry = SimpleNamespace(
        get=lambda _id: entry,
        get_load_error=lambda _id: None,
        resolve_model=lambda _id: None,
        canonical_id=lambda agent_id: agent_id,
    )
    monkeypatch.setattr(helpers, "_agent_registry", registry)


@pytest.fixture
def flagship(monkeypatch):
    """A chat with GAIA's own program; its ``agent`` is the program."""
    return _Chat(monkeypatch, _Program(), serve=_relayed_to, agent_type="gaia")


@pytest.mark.parametrize("answer, told, sent", [(True, "allow", 2), (False, "deny", 0)])
@pytest.mark.parametrize("mode", session_permissions.MODES)
def test_the_flagship_reads_only_on_the_phones_answer(
    flagship, mode, answer, told, sent
):
    session_permissions.for_session(flagship.sid).set_mode(mode)
    [card] = flagship.turn(answer=answer)
    assert card["summary"] == ASKED
    assert card["needs_person"] is True and "always_scope" not in card
    assert flagship.agent.told == [told]
    assert flagship.agent.sent == sent


def test_the_flagship_is_told_when_nobody_answers(monkeypatch, flagship):
    monkeypatch.setattr(session_permissions, "CONFIRM_TIMEOUT_SECONDS", 0.6)
    [card] = flagship.turn()
    assert card["summary"] == ASKED
    assert flagship.agent.told == ["timeout"]
    assert flagship.agent.sent == 0


def test_the_flagship_asks_again_in_the_phones_next_reply(flagship):
    assert len(flagship.turn(answer=True)) == 1
    assert flagship.turn(from_phone=False) == []
    assert len(flagship.turn(answer=False)) == 1
    first, on_pc, last = flagship.agent.bodies
    assert "image_consent" not in on_pc, "a turn started on the PC is not asked"
    for body in (first, last):
        assert body["image_consent"]["required"] is True
        assert body["image_consent"]["allowed_model"] is None
    assert flagship.agent.told == ["allow", "deny"]
    assert flagship.agent.sent == 4


def test_the_flagship_takes_no_phone_turn_it_could_not_ask_in(flagship):
    phone = on_listener(flagship.app, ALLOWED)
    phone.state = flagship.app.state
    reply = TestClient(phone, client=PC).post(
        "/api/chat/send",
        json={
            "session_id": flagship.sid,
            "message": "hi",
            "agent_type": "gaia",
            "stream": False,
        },
    )
    assert reply.status_code == 400
    assert flagship.agent.bodies == []
