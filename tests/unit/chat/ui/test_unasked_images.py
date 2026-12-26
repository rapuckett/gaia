# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""A run nobody is asked about sends images only to a reader the user picked.

Schedules, automations and goals share these paths: the PC relays the run to
the agent's own program, or runs the agent in this process. Either way images go
to a model on this PC or the image model picked in Settings, and the run's
result names every image that was left out.
"""

from __future__ import annotations

import asyncio
import json
import sys
import threading
import time
import types
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import gaia.llm.lemonade_client as lemonade_client
import gaia.ui._chat_helpers as helpers
from gaia.agents.base.agent import Agent
from gaia.agents.base.goal_store import GoalStore
from gaia.automations.runner import is_silent
from gaia.llm.lemonade_client import DEFAULT_MODEL_NAME, LemonadeServerDownError
from gaia.ui import followups
from gaia.ui import permissions as session_permissions
from gaia.ui import server
from gaia.ui.agent_loop import AgentLoop, AgentTrigger
from gaia.ui.database import ChatDatabase
from gaia.ui.models import ChatRequest
from gaia.ui.sidecar import daemon_client
from gaia.ui.sse_handler import SSEOutputHandler

from . import test_image_ask_in_process as in_process
from . import test_image_consent as relayed
from .device_scope import ALLOWED, PC, on_listener
from .test_image_ask_in_process import _host, picture  # noqa: F401 - a fixture
from .test_image_consent import (
    ASKS,
    CLOUD_READER,
    OLDER,
    OLDEST,
    UNPLACED,
    _configure,
)


class _Lemonade(relayed._Lemonade):
    """Lists the local default, and a cloud chat model that reads images."""

    def list_models(self, show_all=False):
        listed = super().list_models(show_all)
        listed["data"].append(
            {
                "id": CLOUD_READER,
                "recipe": "cloud",
                "cloud_provider": "fireworks",
                "labels": ["vision"],
            }
        )
        return listed


class _Proxy(relayed._Proxy):
    def __init__(self, capabilities, events):
        super().__init__(capabilities)
        self.events = events

    def query_stream(self, body, read_timeout, on_response):
        self.bodies.append(body)
        on_response(SimpleNamespace(close=lambda: None))
        yield from self.events


@pytest.fixture(autouse=True)
def _models(monkeypatch):
    monkeypatch.setattr(lemonade_client, "LemonadeClient", _Lemonade)
    monkeypatch.setattr(helpers, "_replay_cloud_key_for_relay", lambda *_a: True)
    monkeypatch.setattr(helpers, "_maybe_load_expected_model", lambda *a, **k: None)
    helpers._agent_cache.clear()
    yield
    helpers._agent_cache.clear()


@pytest.fixture
def db():
    database = ChatDatabase(":memory:")
    yield database
    database.close()


FINAL = [{"type": "final", "answer": "Here is your summary."}]


def _relay(monkeypatch, capabilities, *, contract="2.27", events=None):
    proxy = _Proxy(capabilities, FINAL if events is None else events)
    program = "gaiacpp" if contract == "2.27" else "gaiapy"
    handle = SimpleNamespace(api_version=contract, program=program, proxy=lambda: proxy)
    monkeypatch.setattr(daemon_client, "acquire_handle", lambda _id: handle)
    entry = SimpleNamespace(is_sidecar=True, id="gaia", name="GAIA")
    monkeypatch.setattr(
        helpers,
        "_agent_registry",
        SimpleNamespace(
            get=lambda _id: entry,
            get_load_error=lambda _id: None,
            canonical_id=lambda agent_id: agent_id,
            resolve_model=lambda _id: None,
        ),
    )
    return proxy


def _schedule(db):
    return server._run_scheduled_prompt(
        db, "Look at my screenshots", console=SSEOutputHandler(background_mode=True)
    )


def _goal(db):
    """One goal's run; its note, as the Goals page shows it."""
    from gaia.config import gaia_home

    (gaia_home() / "chat").mkdir(parents=True, exist_ok=True)
    (gaia_home() / "chat" / "initialized").touch()
    goal = GoalStore().create_goal("Sort my screenshots", "By content.", source="user")
    loop = AgentLoop()
    loop._db = db
    loop._app_state = SimpleNamespace(tunnel=None, session_locks={})

    async def tick():
        loop._running_lock = asyncio.Lock()
        await loop._process_trigger(AgentTrigger("idle_tick", None))

    asyncio.run(tick())
    return GoalStore().get_goal(goal.id).progress_notes or ""


@pytest.fixture(params=[_schedule, _goal], ids=["schedule", "goal"])
def run(request, db):
    return lambda: request.param(db)


# ── Relayed to the agent's own program ─────────────────────────────────────


def test_gaiacpp_is_told_not_to_read_with_the_chats_own_cloud_model(
    monkeypatch, db, run
):
    _configure()
    db.set_setting("custom_model", CLOUD_READER)
    proxy = _relay(monkeypatch, ASKS)
    run()
    [body] = proxy.bodies
    assert body["model"] == CLOUD_READER
    assert "vision_model" not in body
    assert "sending images to Fireworks AI" in body["vision_unavailable"]
    assert "Reading images" in body["vision_unavailable"]


def test_gaiapy_is_told_nobody_agreed_to_the_chats_own_cloud_model(
    monkeypatch, db, run
):
    _configure(flagship_agent="gaiapy")
    db.set_setting("custom_model", CLOUD_READER)
    proxy = _relay(monkeypatch, {}, contract="2.36")
    run()
    [body] = proxy.bodies
    assert body["image_consent"] == {
        "required": True,
        "allowed_model": None,
        "provider_name": "Fireworks AI",
    }


@pytest.mark.parametrize(
    "agent, capabilities, contract",
    [("gaiacpp", ASKS, "2.27"), ("gaiapy", {}, "2.36")],
)
def test_the_cloud_model_picked_for_images_reads_them(
    monkeypatch, run, agent, capabilities, contract
):
    _configure(vision_model=CLOUD_READER, flagship_agent=agent)
    proxy = _relay(monkeypatch, capabilities, contract=contract)
    run()
    [body] = proxy.bodies
    assert body["image_consent"]["allowed_model"] == CLOUD_READER
    assert "vision_unavailable" not in body
    assert body.get("vision_model") == (CLOUD_READER if agent == "gaiacpp" else None)


@pytest.mark.parametrize(
    "agent, capabilities, contract",
    [("gaiacpp", ASKS, "2.27"), ("gaiapy", {}, "2.36")],
)
def test_a_reader_on_this_pc_reads_them(
    monkeypatch, run, agent, capabilities, contract
):
    _configure(flagship_agent=agent)
    proxy = _relay(monkeypatch, capabilities, contract=contract)
    run()
    [body] = proxy.bodies
    assert "vision_unavailable" not in body
    # Still told to check for itself where the model runs.
    assert body["image_consent"]["required"] is True
    assert body["image_consent"]["allowed_model"] is None


def test_a_reader_nobody_can_place_gets_no_image(monkeypatch, db, run):
    _configure()
    monkeypatch.setattr(_Lemonade, "says_where", False)
    proxy = _relay(monkeypatch, ASKS)
    run()
    [body] = proxy.bodies
    assert "vision_model" not in body
    assert "a model GAIA can't place" in body["vision_unavailable"]


def test_an_unreadable_model_list_counts_as_cloud(monkeypatch, db, run):
    _configure()
    monkeypatch.setattr(_Lemonade, "unreadable", LemonadeServerDownError("down"))
    proxy = _relay(monkeypatch, ASKS)
    run()
    [body] = proxy.bodies
    assert "vision_model" not in body and body["vision_unavailable"]


def test_a_picked_model_nobody_can_place_was_still_picked(monkeypatch, run):
    _configure(vision_model=UNPLACED)
    proxy = _relay(monkeypatch, ASKS)
    run()
    [body] = proxy.bodies
    assert body["image_consent"]["allowed_model"] == UNPLACED


def test_an_older_gaiacpp_is_told_to_leave_images_alone(monkeypatch, db, run):
    _configure()
    db.set_setting("custom_model", CLOUD_READER)
    proxy = _relay(monkeypatch, OLDER)
    run()
    [body] = proxy.bodies
    assert "vision_model" not in body and "image_consent" not in body
    assert "Fireworks AI" in body["vision_unavailable"]


@pytest.mark.parametrize(
    "agent, contract", [("gaiacpp", "2.27"), ("gaiapy", "2.35")]
)
def test_an_agent_that_can_neither_ask_nor_be_told_does_not_run(
    monkeypatch, db, agent, contract
):
    _configure(flagship_agent=agent)
    db.set_setting("custom_model", CLOUD_READER)
    proxy = _relay(monkeypatch, OLDEST, contract=contract)
    with pytest.raises(RuntimeError, match="Update GAIA"):
        _schedule(db)
    assert proxy.bodies == []


def test_an_older_gaiapy_runs_with_the_picked_reader(monkeypatch, db):
    _configure(vision_model=CLOUD_READER, flagship_agent="gaiapy")
    proxy = _relay(monkeypatch, OLDEST, contract="2.35")
    assert _schedule(db) == "Here is your summary."
    assert len(proxy.bodies) == 1


def _refused(tool, args, error):
    return [
        {"type": "tool_call", "tool": tool, "args": args},
        {
            "type": "tool_result",
            "tool": tool,
            "data": {"status": "error", "error": error},
        },
    ]


REFUSAL = "Nobody allowed sending images to {}, so this image was not read. That holds."


@pytest.mark.parametrize(
    "tool, arg, data",
    [
        ("analyze_image", "path", lambda why: {"status": "error", "error": why}),
        # gaiapy sends the line its own summary shows, not the raw result.
        (
            "answer_question_about_image",
            "image_path",
            lambda why: {"success": False, "summary": f"error: {why}"},
        ),
    ],
)
def test_the_result_names_the_images_and_what_to_change(
    monkeypatch, run, tool, arg, data
):
    _configure(vision_model=CLOUD_READER)
    events = []
    for name in ("shots/a.png", "shots/b.png", "shots/a.png"):
        events.append({"type": "tool_call", "tool": tool, "args": {arg: name}})
        why = REFUSAL.format("Fireworks AI")
        events.append({"type": "tool_result", "tool": tool, "data": data(why)})
    _relay(monkeypatch, ASKS, events=events + FINAL)
    result = run()
    assert "Here is your summary." in result
    assert result.endswith(
        "Images GAIA didn't read: a.png, b.png. They would have gone to Fireworks "
        "AI. When GAIA works on its own, it sends images there only if you chose "
        "that model in Settings, under Reading images."
    )


def test_the_result_says_when_the_reader_cannot_be_placed(monkeypatch, run):
    _configure()
    refused = _refused(
        "analyze_image",
        {"path": "a.png"},
        REFUSAL.format("a model GAIA can't place"),
    )
    _relay(monkeypatch, ASKS, events=refused + FINAL)
    assert run().endswith(
        "Images GAIA didn't read: a.png. GAIA can't tell where the model that reads "
        "images runs. When GAIA works on its own, it sends images to that model only "
        "if you chose it in Settings, under Reading images."
    )


def test_a_document_read_without_its_images_is_named_too(monkeypatch, run):
    _configure(flagship_agent="gaiapy")
    events = [
        {"type": "tool_call", "tool": "index_document", "args": {"file_path": "r.pdf"}},
        {
            "type": "tool_result",
            "tool": "index_document",
            "data": {
                "success": True,
                "summary": "Indexed r.pdf (3 chunks)\n"
                "Images not sent to Fireworks AI: r.pdf",
            },
        },
    ]
    _relay(monkeypatch, {}, contract="2.36", events=events + FINAL)
    assert "Images GAIA didn't read: r.pdf. They would have gone to" in run()


def test_a_run_that_fails_still_says_which_image_it_left_out(monkeypatch, db):
    _configure()
    refused = _refused(
        "analyze_image", {"path": "a.png"}, REFUSAL.format("Fireworks AI")
    )
    failed = [{"type": "final", "answer": "The model stopped.", "failed": True}]
    _relay(monkeypatch, ASKS, events=refused + failed)
    with pytest.raises(RuntimeError) as failure:
        _schedule(db)
    assert str(failure.value).startswith("The model stopped.")
    assert "Images GAIA didn't read: a.png." in str(failure.value)


def test_other_failures_are_not_called_unread_images(monkeypatch, run):
    _configure()
    events = _refused("analyze_image", {"path": "a.png"}, "No such file: a.png")
    _relay(monkeypatch, ASKS, events=events + FINAL)
    assert "Images GAIA" not in run()


@pytest.mark.parametrize("answer", ["NOTHING_TO_REPORT", ""])
def test_an_alert_with_an_unread_image_is_not_silent(monkeypatch, db, answer):
    _configure()
    refused = _refused(
        "analyze_image", {"path": "a.png"}, REFUSAL.format("Fireworks AI")
    )
    _relay(
        monkeypatch, ASKS, events=refused + [{"type": "final", "answer": answer}]
    )
    result = _schedule(db)
    assert result.startswith("Images GAIA didn't read: a.png.")
    assert not is_silent(result)


def test_a_question_about_an_image_does_not_end_the_run(monkeypatch, db):
    """gaiacpp asks when it can't confirm the reader is on this PC."""
    _configure()
    asked = {
        "type": "needs_confirmation",
        "action": "send_image_to_cloud",
        "summary": "Send this image?",
        "confirm_id": "c-1",
        "args": {"path": "a.png"},
        "needs_person": True,
    }
    proxy = _relay(monkeypatch, ASKS, events=[asked] + FINAL)
    assert _schedule(db) == "Here is your summary."
    assert [decision for _, decision, _ in proxy.decisions] == ["timeout"]


# ── In this process ────────────────────────────────────────────────────────


class _Agent(in_process._Agent):
    def __init__(self, config, picture):
        super().__init__(picture)
        self.config = config

    def process_query(self, _message, **_kwargs):
        self._read()
        for result in self.results:
            self.console.print_tool_usage("analyze_image")
            self.console.pretty_print_json(
                {"image_path": self.picture}, title="Arguments"
            )
            self.console.pretty_print_json(result, title="Tool Result")
        return {"result": "Here is your summary."}


@pytest.fixture
def agents(monkeypatch, picture):  # noqa: F811
    """Every flagship built in this process, each reading with a cloud model."""
    built = []

    def build(config):
        built.append(_Agent(config, picture))
        return built[-1]

    module = types.ModuleType("gaiapy.agent")
    module.GaiaAgent = build
    module.GaiaAgentConfig = SimpleNamespace
    monkeypatch.setitem(sys.modules, "gaiapy", types.ModuleType("gaiapy"))
    monkeypatch.setitem(sys.modules, "gaiapy.agent", module)
    monkeypatch.setattr("gaia.llm.image_gate._runs_here", lambda *_a: False)
    monkeypatch.setattr(helpers, "_native_flagship_chosen", lambda: False)
    for step in ("_restore_model_history", "_register_agent_memory_ops"):
        monkeypatch.setattr(helpers, step, lambda *a, **k: None)
    entry = SimpleNamespace(is_sidecar=False, id="gaia", name="GAIA")
    monkeypatch.setattr(
        helpers,
        "_agent_registry",
        SimpleNamespace(
            get=lambda _id: entry,
            get_load_error=lambda _id: None,
            canonical_id=lambda agent_id: agent_id,
            resolve_model=lambda _id: None,
        ),
    )
    return built


def test_in_process_an_unpicked_cloud_reader_gets_no_image(agents, run):
    _configure(flagship_agent="gaiapy")
    result = run()
    [agent] = agents
    assert agent.sent == 0
    assert all("Nobody allowed" in r["error"] for r in agent.results)
    assert "Images GAIA didn't read: a.png. They would have gone to" in result


def test_in_process_the_picked_cloud_reader_reads(agents, run):
    _configure(flagship_agent="gaiapy", vision_model=in_process.CLOUD)
    assert "Images GAIA didn't read" not in run()
    [agent] = agents
    assert agent.sent == 2


def test_in_process_a_reader_on_this_pc_reads(monkeypatch, agents, run):
    _configure(flagship_agent="gaiapy")
    monkeypatch.setattr("gaia.llm.image_gate._runs_here", lambda *_a: True)
    run()
    [agent] = agents
    assert agent.sent == 2


def test_a_goal_that_gives_its_own_reason_still_names_the_images(
    monkeypatch, db, agents
):
    _configure(flagship_agent="gaiapy")
    read = _Agent.process_query

    def finish(self, message, **kwargs):
        self.console.loop_state_directive = {
            "directive": "idle",
            "reason": "Sorted.",
            "goal_outcome": "done",
        }
        return read(self, message, **kwargs)

    monkeypatch.setattr(_Agent, "process_query", finish)
    note = _goal(db)
    assert note.startswith("Sorted.")
    assert "Images GAIA didn't read: a.png." in note


# ── A phone message joining a reply started on the PC ──────────────────────


class _Joined(in_process._Agent):
    """Reads its picture once before the phone's message reaches it, once after."""

    queue_followup = Agent.queue_followup

    def __init__(self, picture):
        super().__init__(picture)
        self._followup_queue = None
        self.started = threading.Event()
        self.go_on = threading.Event()
        self.took = []

    def _read(self):
        self.results = [self._analyze_image(self.picture)]
        self.started.set()
        assert self.go_on.wait(30)
        while not self._followup_queue.empty():
            self.took.append(self._followup_queue.get_nowait())
        self.results += [self._analyze_image(self.picture) for _ in range(2)]


def _joined_turn(monkeypatch, picture, *, from_phone, images_allowed=None, answer=None):
    """A turn started on the PC that a follow-up joins; the agent and its cards."""
    monkeypatch.setattr("gaia.llm.image_gate._runs_here", lambda *_a: False)
    agent = _Joined(picture)
    chat = in_process._Chat(monkeypatch, agent)
    client = chat.pc
    if from_phone:
        phone = on_listener(chat.app, ALLOWED)
        phone.state = chat.app.state
        client = TestClient(phone, client=PC)

    def follow_up():
        assert agent.started.wait(30)
        body = {"session_id": chat.sid, "text": "and the other one"}
        if images_allowed is not None:
            body["images_allowed"] = images_allowed
        sent.append(client.post("/api/chat/followup", json=body))
        agent.go_on.set()

    sent = []
    sender = threading.Thread(target=follow_up, daemon=True)
    sender.start()
    cards = _answered(monkeypatch, chat, answer)
    sender.join(30)
    assert sent[0].status_code == 200, sent[0].text
    assert agent.took == ["and the other one"]
    return agent, cards


def _answered(monkeypatch, chat, answer, client=None, images_allowed=None):
    monkeypatch.setattr(session_permissions, "CONFIRM_TIMEOUT_SECONDS", 5)
    replies = []
    body = {
        "session_id": chat.sid,
        "message": "hi",
        "agent_type": "gaia",
        "stream": True,
    }
    if images_allowed is not None:
        body["images_allowed"] = images_allowed
    client = client or chat.pc
    sender = threading.Thread(
        target=lambda: replies.append(client.post("/api/chat/send", json=body)),
        daemon=True,
    )
    sender.start()
    deadline = time.monotonic() + 60
    while sender.is_alive() and time.monotonic() < deadline:
        handler = helpers._active_sse_handlers.get(chat.sid)
        confirm_id = getattr(handler, "_confirm_id", None)
        if confirm_id and answer is not None:
            chat.pc.post(
                "/api/chat/confirm-tool",
                json={
                    "session_id": chat.sid,
                    "confirm_id": confirm_id,
                    "approved": answer,
                },
            )
            answer = None
        time.sleep(0.02)
    [reply] = replies
    events = [
        json.loads(line[len("data: ") :])
        for line in reply.text.splitlines()
        if line.startswith("data: {")
    ]
    return [e for e in events if e.get("type") == "permission_request"]


@pytest.mark.parametrize("answer, sent", [(True, 3), (False, 1)])
def test_a_phone_message_makes_the_reply_ask_from_then_on(
    monkeypatch, picture, answer, sent  # noqa: F811
):
    agent, cards = _joined_turn(monkeypatch, picture, from_phone=True, answer=answer)
    [card] = cards
    assert card["summary"] == in_process.ASKED
    assert agent.sent == sent


def test_the_yes_that_came_with_the_phones_message_counts(
    monkeypatch, picture  # noqa: F811
):
    agent, cards = _joined_turn(
        monkeypatch, picture, from_phone=True, images_allowed=["fireworks"]
    )
    assert cards == [] and agent.sent == 3


def test_a_message_added_on_the_pc_changes_nothing(monkeypatch, picture):  # noqa: F811
    agent, cards = _joined_turn(
        monkeypatch, picture, from_phone=False, images_allowed=[]
    )
    assert cards == [] and agent.sent == 3


# ── A reply shared by two phones ───────────────────────────────────────────

YES, NO = ["fireworks"], []
#: Stands for a message typed on the PC, in place of what a phone sends.
FROM_THE_PC = None


class _Shared(in_process._Agent):
    """Reads its picture once at the start, and once after each message."""

    def __init__(self, picture, messages, takes):
        super().__init__(picture)
        self._followup_queue = None
        self.takes = takes
        self.read = [threading.Event() for _ in range(messages + 1)]
        self.tried = [threading.Event() for _ in range(messages)]
        self.sent_after = []

    def queue_followup(self, text):
        return self.takes and Agent.queue_followup(self, text)

    def _read(self):
        for step, done in enumerate(self.read):
            if step:
                assert self.tried[step - 1].wait(30)
            self.results.append(self._analyze_image(self.picture))
            self.sent_after.append(self.sent)
            done.set()


def _shared_turn(monkeypatch, picture, started, *messages, answer=False, takes=True):
    """Images sent after each step of a reply *started* by one phone, or the PC, and
    joined by *messages*; and how many questions it asked."""
    monkeypatch.setattr("gaia.llm.image_gate._runs_here", lambda *_a: False)
    agent = _Shared(picture, len(messages), takes)
    chat = in_process._Chat(monkeypatch, agent)
    listener = on_listener(chat.app, ALLOWED)
    listener.state = chat.app.state
    phone = TestClient(listener, client=PC)
    codes = []

    def follow_up():
        for step, allowed in enumerate(messages):
            assert agent.read[step].wait(30)
            body = {"session_id": chat.sid, "text": f"message {step}"}
            client = chat.pc
            if allowed is not FROM_THE_PC:
                client, body["images_allowed"] = phone, allowed
            codes.append(client.post("/api/chat/followup", json=body).status_code)
            agent.tried[step].set()

    sender = threading.Thread(target=follow_up, daemon=True)
    sender.start()
    on_pc = started is FROM_THE_PC
    cards = _answered(monkeypatch, chat, answer, chat.pc if on_pc else phone, started)
    sender.join(30)
    assert codes == [200 if takes else 409] * len(messages)
    return agent.sent_after, len(cards)


@pytest.mark.parametrize(
    "started, messages, sent, asked",
    [
        # The second phone didn't agree to what the first did.
        (YES, [NO], [1, 1], 1),
        (FROM_THE_PC, [YES, NO], [1, 2, 2], 1),
        # The first didn't agree to what the second did.
        (FROM_THE_PC, [NO, YES], [1, 1, 1], 1),
        (NO, [YES], [0, 0], 1),
        # Both did, or the same phone wrote again.
        (YES, [YES], [1, 2], 0),
        (YES, [["amd", "fireworks"]], [1, 2], 0),
        (FROM_THE_PC, [YES, YES], [1, 2, 3], 0),
        # The PC's own message changes nothing.
        (YES, [FROM_THE_PC], [1, 2], 0),
        (FROM_THE_PC, [YES, FROM_THE_PC], [1, 2, 3], 0),
    ],
)
def test_an_image_never_goes_out_on_another_phones_yes(
    monkeypatch, picture, started, messages, sent, asked  # noqa: F811
):
    """Every question here is answered with no, so what was sent needed none."""
    assert _shared_turn(monkeypatch, picture, started, *messages) == (sent, asked)


@pytest.mark.parametrize(
    "started, messages, sent",
    [(NO, [NO], [1, 2]), (YES, [NO, NO], [1, 2, 3])],
)
def test_a_yes_given_in_the_reply_covers_everyone_in_it(
    monkeypatch, picture, started, messages, sent  # noqa: F811
):
    taken = _shared_turn(monkeypatch, picture, started, *messages, answer=True)
    assert taken == (sent, 1)


@pytest.mark.parametrize(
    "started, messages, sent",
    [(FROM_THE_PC, [NO, YES], [1, 1, 1]), (YES, [NO], [1, 1])],
)
def test_a_message_the_agent_refuses_never_allows_more(
    monkeypatch, picture, started, messages, sent  # noqa: F811
):
    taken = _shared_turn(monkeypatch, picture, started, *messages, takes=False)
    assert taken == (sent, 1)


# ── The same, relayed to the agent's own program ───────────────────────────


def _relayed_turn(
    monkeypatch, capabilities, *, contract, away=False, images_allowed=None
):
    """Run a relayed turn, handing each phone's message to it while it runs."""
    delivered = {}
    proxy = _Proxy(capabilities, FINAL)
    program = "gaiacpp" if contract == "2.27" else "gaiapy"
    handle = SimpleNamespace(api_version=contract, program=program, proxy=lambda: proxy)
    monkeypatch.setattr(daemon_client, "acquire_handle", lambda _id: handle)
    monkeypatch.setattr("gaia.ui.sidecar.grants.reconcile", lambda *_a, **_k: None)
    proxy.followup = lambda _run_id, text: {"delivered": True}

    def running(*_a, **_k):
        for name, allowed in {
            "pc": None,
            "phone": [],
            "phone that said yes": ["fireworks"],
        }.items():
            delivered[name] = followups.deliver("s", name, allowed)

    monkeypatch.setattr("gaia.ui.sidecar.relay.relay_query", running)
    helpers._dispatch_sidecar_query(
        SSEOutputHandler(),
        ChatRequest(
            session_id="s",
            message="hi",
            agent_type="gaia",
            images_allowed=images_allowed,
        ),
        [],
        DEFAULT_MODEL_NAME,
        "gaia",
        session_id="s",
        record_followup=lambda _text: None,
        away=away,
    )
    return delivered


@pytest.mark.parametrize(
    "agent, capabilities, contract",
    [
        ("gaiacpp", ASKS, "2.27"),
        ("gaiacpp", OLDER, "2.27"),
        ("gaiapy", {}, "2.36"),
    ],
)
def test_a_relayed_reply_takes_only_a_phone_that_agreed_to_its_reader(
    monkeypatch, agent, capabilities, contract
):
    _configure(vision_model=CLOUD_READER, flagship_agent=agent)
    assert _relayed_turn(monkeypatch, capabilities, contract=contract) == {
        "pc": True,
        "phone": False,
        "phone that said yes": True,
    }


@pytest.mark.parametrize(
    "agent, capabilities, contract",
    [("gaiacpp", ASKS, "2.27"), ("gaiapy", {}, "2.36")],
)
def test_a_relayed_reply_that_reads_images_here_takes_any_phone(
    monkeypatch, agent, capabilities, contract
):
    _configure(flagship_agent=agent)
    taken = _relayed_turn(monkeypatch, capabilities, contract=contract)
    assert set(taken.values()) == {True}


def test_a_relayed_reply_started_on_a_phone_already_asks(monkeypatch):
    _configure(vision_model=CLOUD_READER)
    taken = _relayed_turn(monkeypatch, ASKS, contract="2.27", away=True)
    assert set(taken.values()) == {True}


@pytest.mark.parametrize(
    "agent, capabilities, contract",
    [
        ("gaiacpp", ASKS, "2.27"),
        ("gaiacpp", OLDER, "2.27"),
        ("gaiapy", {}, "2.36"),
    ],
)
def test_a_relayed_reply_allowed_a_reader_takes_only_a_phone_that_agreed_too(
    monkeypatch, agent, capabilities, contract
):
    _configure(vision_model=CLOUD_READER, flagship_agent=agent)
    taken = _relayed_turn(
        monkeypatch, capabilities, contract=contract, away=True, images_allowed=YES
    )
    assert taken == {"pc": True, "phone": False, "phone that said yes": True}


@pytest.mark.parametrize(
    "agent, capabilities, contract",
    [("gaiacpp", OLDER, "2.27"), ("gaiapy", {}, "2.36")],
)
def test_a_relayed_reply_from_a_phone_that_reads_images_here_takes_any_phone(
    monkeypatch, agent, capabilities, contract
):
    _configure(flagship_agent=agent)
    taken = _relayed_turn(monkeypatch, capabilities, contract=contract, away=True)
    assert set(taken.values()) == {True}


def test_a_reader_that_cannot_be_checked_takes_no_phone(monkeypatch):
    _configure()
    monkeypatch.setattr(_Lemonade, "unreadable", LemonadeServerDownError("down"))
    taken = _relayed_turn(monkeypatch, ASKS, contract="2.27")
    assert taken["pc"] is True and taken["phone"] is False
