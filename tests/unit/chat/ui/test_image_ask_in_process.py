# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""An agent running inside the Agent UI's own server asks a phone about an image.

Every turn goes through the real route, and the console is the one that path
makes: no test here sets an attribute on it.
"""

from __future__ import annotations

import io
import json
import sys
import threading
import time
import types
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import gaia.llm.image_gate as gate_mod
import gaia.ui._chat_helpers as helpers
from gaia.agents.base.agent import Agent, ToolExecutionTimeout
from gaia.agents.base.call_risk import NEEDS_PERSON_ARG, RISK_NOTE_ARG
from gaia.agents.base.person_approval import a_person_can_answer
from gaia.llm.image_gate import ImageGate, image_gate
from gaia.llm.vlm_client import VLMClient
from gaia.tool_cancellation import set_tool_cancel_event, tool_cancelled
from gaia.ui import permissions as session_permissions
from gaia.ui import server
from gaia.ui.agent_loop import AgentLoop
from gaia.ui.database import ChatDatabase
from gaia.ui.sse_handler import SSEOutputHandler
from gaia.vlm.mixin import VLMToolsMixin

from .device_scope import ALLOWED, PC, on_listener

CLOUD = "fireworks.qwen3-vl"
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
    """Serve *agent* from this process, as a source or pip install does."""
    entry = SimpleNamespace(is_sidecar=False, id="gaia", name="GAIA")
    registry = SimpleNamespace(
        get=lambda _id: entry,
        get_load_error=lambda _id: None,
        resolve_model=lambda _id: None,
        canonical_id=lambda agent_id: agent_id,
        create_agent=lambda _id, **_kwargs: agent,
    )
    monkeypatch.setattr(helpers, "_agent_registry", registry)
    monkeypatch.setattr(helpers, "_native_flagship_chosen", lambda: False)


class _Chat:
    """One chat on a server that runs *agent* in process."""

    def __init__(self, monkeypatch, agent):
        self.app = server.create_app(db_path=":memory:")
        _in_process(monkeypatch, agent)
        self.agent = agent
        self.pc = TestClient(self.app, client=PC)
        made = self.pc.post("/api/sessions", json={"agent_type": "gaia"})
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
            "agent_type": "gaia",
            "stream": stream,
        }
        sender = threading.Thread(
            target=lambda: replies.append(client.post("/api/chat/send", json=body)),
            daemon=True,
        )
        sender.start()
        deadline = time.monotonic() + 60
        while sender.is_alive() and time.monotonic() < deadline:
            confirm_id = getattr(
                helpers._active_sse_handlers.get(sid), "_confirm_id", None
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


# ── Runs nobody watches ────────────────────────────────────────────────────


def _asked(console):
    events = []
    while not console.event_queue.empty():
        events.append(console.event_queue.get_nowait())
    return [e for e in events if e and e.get("type") == "permission_request"]


async def test_a_scheduled_run_is_never_asked_and_sends_nothing_past_a_gate(
    monkeypatch, picture
):
    agent = _Agent(picture, gate=ImageGate())
    _in_process(monkeypatch, agent)
    fake = types.ModuleType("gaiapy.agent")
    fake.GaiaAgent = lambda _config: agent
    fake.GaiaAgentConfig = SimpleNamespace
    monkeypatch.setitem(sys.modules, "gaiapy", types.ModuleType("gaiapy"))
    monkeypatch.setitem(sys.modules, "gaiapy.agent", fake)

    runs = server._ScheduledRuns(ChatDatabase(":memory:"), timeout=30)
    answer = await runs.run("read the picture")
    assert answer.startswith("done\n\nImages GAIA didn't read: a.png.")

    assert agent.console.background_mode is True
    assert _asked(agent.console) == []
    assert all("Nobody allowed" in r["error"] for r in agent.results)
    assert agent.sent == 0


async def test_a_goal_on_the_chats_cached_agent_is_never_asked(monkeypatch, picture):
    agent = _Agent(picture, gate=ImageGate())
    _in_process(monkeypatch, agent)
    db = ChatDatabase(":memory:")
    session = db.create_session(model="M-GGUF", agent_type="chat")
    helpers._store_agent(session["id"], "M-GGUF", [], agent, "chat")
    monkeypatch.setattr(helpers, "_should_relay_to_sidecar", lambda *_a: False)
    loop = AgentLoop()
    loop._db = db
    monkeypatch.setattr(AgentLoop, "_get_actionable_goals", lambda self: [])
    monkeypatch.setattr(AgentLoop, "_settle_goal", staticmethod(lambda *a: None))
    goal = SimpleNamespace(priority="high", title="t", description="")

    await loop._execute_tick(session["id"], session, [goal])

    assert len(agent.results) == 2, "the goal ran on this agent"
    assert _asked(agent.console) == []
    assert agent.sent == 0
