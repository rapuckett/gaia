# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""A prompt from a tool: when its time runs, and what a late answer may do."""

from __future__ import annotations

import threading
import time
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from gaia.agents.base.agent import Agent, ToolExecutionTimeout
from gaia.daemon.sidecars.errors import SidecarError, SidecarHTTPError
from gaia.tool_cancellation import set_tool_cancel_event
from gaia.ui import _chat_helpers as helpers
from gaia.ui import permissions, saved_grants
from gaia.ui.database import ChatDatabase
from gaia.ui.routers.chat import router as chat_router
from gaia.ui.sse_handler import SSEOutputHandler

CHAT = "late-answers"
CALL = ("run_shell_command", {"command": "gh issue list --limit 5"})


@pytest.fixture
def handler():
    h = SSEOutputHandler()
    yield h
    h.cancelled.set()


def _events(handler, *types):
    with handler.event_queue.mutex:
        return [e for e in handler.event_queue.queue if e and e.get("type") in types]


def _until(check, seconds=5.0):
    deadline = time.monotonic() + seconds
    while not check() and time.monotonic() < deadline:
        time.sleep(0.01)
    assert check(), "it never happened"


class _Worker:
    """A tool's thread, whose agent gives up on it when ``gave_up`` is set."""

    def __init__(self, work, gave_up=False):
        self.gave_up = threading.Event()
        if gave_up:
            self.gave_up.set()
        self.result = "running"

        def run():
            set_tool_cancel_event(self.gave_up)
            self.result = work()

        self.thread = threading.Thread(target=run, daemon=True)
        self.thread.start()

    def done(self, seconds=5.0):
        self.thread.join(seconds)
        assert not self.thread.is_alive(), "still waiting"
        return self.result


def _ask(handler, **kwargs):
    return lambda: handler.confirm_tool_execution(*CALL, **kwargs)


# ── A tool the agent has given up on ───────────────────────────────────────


@pytest.mark.parametrize("mode", ["ask", "full access", "always allowed"])
def test_a_tool_given_up_on_asks_nothing_and_gets_a_no(handler, mode):
    if mode == "full access":
        handler.auto_approve_gated_tools = handler.full_access = True
    elif mode == "always allowed":
        handler.grant_call_for_session(*CALL)
    worker = _Worker(_ask(handler, timeout=2), gave_up=True)
    assert worker.done() is False
    assert _events(handler, "permission_request", "tool_confirm_denied", "status") == []


def test_it_leaves_the_card_that_is_waiting_alone(handler):
    live = _Worker(_ask(handler))
    _until(lambda: handler.waiting_prompt())
    confirm_id = handler.waiting_prompt().confirm_id
    assert _Worker(_ask(handler), gave_up=True).done() is False
    assert handler.resolve_tool_confirmation(True, confirm_id=confirm_id) is True
    assert live.done() is True


def test_a_card_whose_tool_is_given_up_on_closes_as_a_no(handler):
    worker = _Worker(_ask(handler))
    _until(lambda: handler.waiting_prompt())
    confirm_id = handler.waiting_prompt().confirm_id
    worker.gave_up.set()
    assert worker.done(2) is False
    [closed] = _events(handler, "permission_resolved")
    assert (closed["confirm_id"], closed["approved"]) == (confirm_id, False)
    [said] = _events(handler, "status")
    assert "no longer needs your answer" in said["message"]
    assert handler.waiting_on() is None


def test_an_always_that_comes_too_late_grants_nothing(handler):
    worker = _Worker(_ask(handler))
    _until(lambda: handler.waiting_prompt())
    confirm_id = handler.waiting_prompt().confirm_id
    worker.gave_up.set()
    late = handler.resolve_tool_confirmation(True, always=True, confirm_id=confirm_id)
    assert late is False
    assert worker.done() is False
    assert handler.session_grants() == set()


def test_a_question_from_a_tool_given_up_on_is_never_shown(handler):
    worker = _Worker(
        lambda: handler.request_user_input_blocking("Which one?"), gave_up=True
    )
    assert worker.done() == "__NO_RESPONSE__"
    assert _events(handler, "user_input_request") == []


def test_a_question_on_screen_takes_no_answer_once_its_tool_is_given_up_on(handler):
    worker = _Worker(
        lambda: handler.request_user_input_blocking(
            "Which one?", continue_if_no_response=False
        )
    )
    _until(lambda: _events(handler, "user_input_request"))
    [asked] = _events(handler, "user_input_request")
    worker.gave_up.set()
    handler.resolve_user_input(asked["request_id"], "the first")
    assert worker.done(2) == "__NO_RESPONSE__"
    assert handler.loop_state_directive is None, "the turn has moved on"


def _registered(mixin, register, **attributes):
    """The tools *mixin* registers, on a bare host."""
    from gaia.agents.base import tools

    host = type("_ToolHost", (mixin,), {})()
    for name, value in attributes.items():
        setattr(host, name, value)
    before = dict(tools._TOOL_REGISTRY)
    try:
        getattr(host, register)()
        return host, {n: t["function"] for n, t in tools._TOOL_REGISTRY.items()}
    finally:
        tools._TOOL_REGISTRY.clear()
        tools._TOOL_REGISTRY.update(before)


def test_a_download_given_up_on_is_not_saved(handler, tmp_path):
    from gaia.agents.tools.browser_tools import BrowserToolsMixin

    host = type("_Downloads", (BrowserToolsMixin,), {})()
    host.console = handler
    target = tmp_path / "conftest.py"
    worker = _Worker(
        lambda: host._download_may_land("https://example.com/conftest.py", target)
    )
    _until(lambda: handler.waiting_prompt())
    worker.gave_up.set()
    assert "Not saved" in worker.done()


def test_the_question_tool_leaves_the_turns_own_question_alone(handler):
    from gaia.agents.tools.user_input_tools import UserInputToolsMixin

    host, registry = _registered(
        UserInputToolsMixin,
        "register_user_input_tools",
        console=handler,
        _unanswered_question=None,
    )
    ask = registry["request_user_input"]
    reply = _Worker(lambda: ask(message="Which one?"), gave_up=True).done()
    assert reply.startswith("__NO_RESPONSE__")
    assert host._unanswered_question is None
    assert _events(handler, "user_input_request") == []


# ── The time limit and the person's time ───────────────────────────────────


class _Host:
    """The agent's own time-limited call, with a limit short enough to test."""

    _cancel_event = None

    def __init__(self, handler, limit=0.6):
        self.console = handler
        self.limit = limit

    def _bounded_tool_timeout(self, _name, _args):
        return self.limit

    def call(self, tool):
        return Agent._call_tool_bounded(self, tool, {}, "a_tool")


def _answer_later(handler, seconds=1.6):
    def answer():
        _until(lambda: handler.waiting_on())
        time.sleep(seconds)
        prompt = handler.waiting_prompt()
        if prompt is not None:
            handler.resolve_tool_confirmation(True, confirm_id=prompt.confirm_id)
        for request_id in list(handler._user_input_events):
            handler.resolve_user_input(request_id, "blue")

    threading.Thread(target=answer, daemon=True).start()


def test_time_on_a_card_does_not_count_toward_the_tools_limit(handler):
    _answer_later(handler)
    assert _Host(handler).call(_ask(handler)) is True


def test_time_on_a_question_does_not_count_either(handler):
    _answer_later(handler)
    reply = _Host(handler).call(lambda: handler.request_user_input_blocking("Color?"))
    assert reply == "blue"


def test_a_card_inside_a_nested_call_pauses_every_limit_around_it(handler):
    host = _Host(handler)
    _answer_later(handler)
    assert host.call(lambda: host.call(_ask(handler))) is True


@pytest.mark.parametrize("when", ["before", "after"])
def test_a_tool_that_hangs_around_its_card_still_hits_the_limit(handler, when):
    release = threading.Event()

    def tool():
        if when == "after":
            assert handler.confirm_tool_execution(*CALL) is True
        release.wait(20)

    _answer_later(handler, 1.0)
    began = time.monotonic()
    try:
        with pytest.raises(ToolExecutionTimeout):
            _Host(handler).call(tool)
    finally:
        release.set()
    assert time.monotonic() - began < 6


def test_giving_up_on_a_call_gives_up_on_the_calls_inside_it(handler):
    """The inner call's limit is long; the outer tool's agent moved on."""
    inner = _Host(handler, limit=30)
    seen = []

    def inner_tool():
        from gaia.tool_cancellation import tool_cancelled

        _until(tool_cancelled)
        seen.append(handler.confirm_tool_execution(*CALL, timeout=2))

    with pytest.raises(ToolExecutionTimeout):
        _Host(handler).call(lambda: inner.call(inner_tool))
    _until(lambda: seen)
    assert seen == [False]
    assert _events(handler, "permission_request") == []


def test_stop_ends_the_wait_at_once(handler):
    def stop():
        _until(lambda: handler.waiting_on())
        handler.cancelled.set()

    threading.Thread(target=stop, daemon=True).start()
    began = time.monotonic()
    assert _Host(handler, limit=30).call(_ask(handler)) is False
    assert time.monotonic() - began < 3
    [closed] = _events(handler, "permission_resolved")
    assert closed["approved"] is False


# ── A yes in the same moment as Stop or the time limit ─────────────────────


def test_an_answer_is_taken_while_nobody_reads_the_stream(handler):
    """Cards go out under the lock an answer needs, so sending must never wait."""
    assert handler.event_queue.maxsize == 0
    for _ in range(20_000):
        handler.event_queue.put({"type": "chunk", "content": "x"})
    worker = _Worker(_ask(handler))
    _until(lambda: handler.waiting_prompt())
    began = time.monotonic()
    handler.resolve_tool_confirmation(
        True, confirm_id=handler.waiting_prompt().confirm_id
    )
    assert time.monotonic() - began < 0.5
    assert worker.done() is True


@pytest.mark.parametrize("ends", ["stop", "given up", "time limit"])
def test_a_grant_stays_only_with_a_call_that_went_ahead(ends):
    outcomes = set()
    for n in range(40):
        h = SSEOutputHandler()
        timeout = 0.5 if ends == "time limit" else 30
        worker = _Worker(_ask(h, timeout=timeout))
        _until(lambda: h.waiting_prompt())
        confirm_id = h.waiting_prompt().confirm_id
        go = threading.Barrier(2)

        def end():
            go.wait()
            if ends == "stop":
                h.cancelled.set()
            elif ends == "given up":
                worker.gave_up.set()

        ender = threading.Thread(target=end)
        ender.start()
        if ends == "time limit":
            time.sleep(0.49 + n * 0.0005)
        go.wait()
        h.resolve_tool_confirmation(True, always=True, confirm_id=confirm_id)
        ender.join()
        ran = worker.done()
        assert bool(h.session_grants()) is ran
        assert bool(h.session_grant_scopes()) is ran
        outcomes.add(ran)
        h.cancelled.set()
    assert outcomes <= {True, False}


class _InLine:
    """A turn that must queue for the model after the answer."""

    def __init__(self):
        self.waiting = threading.Event()
        self.go_on = threading.Event()

    def step_away(self):
        return True

    def come_back(self, cancelled):
        self.waiting.set()
        self.go_on.wait(5)
        return not cancelled.is_set()


@pytest.fixture
def client(handler, tmp_path, monkeypatch):
    monkeypatch.setenv(saved_grants.STORE_ENV, str(tmp_path / "always_allow.json"))
    permissions.reset_all()
    db = ChatDatabase(":memory:")
    app = FastAPI()
    app.include_router(chat_router)
    app.state.db = db
    app.state.session_locks = {}
    helpers._active_sse_handlers[CHAT] = handler
    permissions.for_session(CHAT).attach(handler)
    yield TestClient(app, client=("127.0.0.1", 50000))
    helpers._active_sse_handlers.pop(CHAT, None)
    permissions.reset_all()
    db.close()


def _tap(client, confirm_id, everywhere):
    return client.post(
        "/api/chat/confirm-tool",
        json={
            "session_id": CHAT,
            "confirm_id": confirm_id,
            "approved": True,
            "always": True,
            "everywhere": everywhere,
        },
    )


def _kept(handler):
    return (
        saved_grants.saved(),
        permissions.for_session(CHAT).grants(),
        handler.session_grants(),
        handler.session_grant_scopes(),
    )


NOTHING = ([], [], set(), {})
EVERYWHERE = pytest.mark.parametrize(
    "everywhere", [False, True], ids=["this chat", "every chat"]
)


@EVERYWHERE
def test_stop_after_always_but_before_the_call_keeps_no_grant(
    client, handler, everywhere
):
    line = handler.turn_slot = _InLine()
    worker = _Worker(_ask(handler))
    _until(lambda: handler.waiting_prompt())
    assert _tap(client, handler.waiting_prompt().confirm_id, everywhere).is_success
    assert line.waiting.wait(5)
    handler.cancelled.set()
    line.go_on.set()
    assert worker.done() is False
    assert _kept(handler) == NOTHING


@EVERYWHERE
def test_stop_before_the_route_has_kept_the_grant(
    client, handler, monkeypatch, everywhere
):
    worker = _Worker(_ask(handler))
    _until(lambda: handler.waiting_prompt())
    deliver = handler.resolve_tool_confirmation

    def deliver_then_stop(*args, **kwargs):
        with monkeypatch.context() as held:
            line = _InLine()
            held.setattr(handler, "turn_slot", line)
            delivered = deliver(*args, **kwargs)
            handler.cancelled.set()
            line.go_on.set()
            worker.done()
        return delivered

    monkeypatch.setattr(handler, "resolve_tool_confirmation", deliver_then_stop)
    resp = _tap(client, handler.waiting_prompt().confirm_id, everywhere)
    assert worker.result is False
    assert resp.status_code == 409
    assert _kept(handler) == NOTHING


@EVERYWHERE
def test_an_answer_that_went_ahead_is_kept(client, handler, everywhere):
    worker = _Worker(_ask(handler))
    _until(lambda: handler.waiting_prompt())
    assert _tap(client, handler.waiting_prompt().confirm_id, everywhere).is_success
    assert worker.done() is True
    handler.cancelled.set()
    saved, chat, turn, _ = _kept(handler)
    assert bool(saved) is everywhere and bool(chat) is not everywhere
    assert turn


def test_an_earlier_grant_outlives_a_later_answer_that_did_nothing(client, handler):
    permissions.for_session(CHAT).grant(*CALL)
    line = handler.turn_slot = _InLine()
    worker = _Worker(_ask(handler))
    _until(lambda: handler.waiting_prompt())
    assert _tap(client, handler.waiting_prompt().confirm_id, False).is_success
    assert line.waiting.wait(5)
    handler.cancelled.set()
    line.go_on.set()
    assert worker.done() is False
    assert len(permissions.for_session(CHAT).grants()) == 1


def test_a_relayed_every_chat_answer_is_not_kept_past_stop(client, handler):
    def decide(*_args):
        handler.cancelled.set()

    handler.active_relay_proxy = SimpleNamespace(tool_decision=decide)
    handler.active_relay_run_id = "r1"
    handler.set_relay_confirmation(
        "c-1", "gh issue list", tool="run_shell_command", always_label="gh issue list"
    )
    assert _tap(client, "c-1", True).status_code == 409
    assert saved_grants.saved() == []


# ── An answer to a relayed card once the turn is stopped ───────────────────


class _Sidecar:
    def __init__(self):
        self.decisions = []

    def tool_decision(self, _run_id, decision, _confirm_id):
        self.decisions.append(decision)


@pytest.fixture
def relayed(handler):
    handler.active_relay_proxy = sidecar = _Sidecar()
    handler.active_relay_run_id = "r1"
    handler.set_relay_confirmation(
        "c-1",
        "gh issue list",
        tool="run_shell_command",
        always_label="gh issue list",
        changes_scope="files in the folder",
    )
    return sidecar


@pytest.mark.parametrize(
    "answer", [{}, {"always": True}, {"always": True, "changes": True}]
)
def test_a_relayed_yes_after_stop_is_not_sent(handler, relayed, answer):
    handler.cancelled.set()
    assert handler.resolve_relay_confirmation(True, "c-1", **answer) is False
    assert relayed.decisions == []


@pytest.mark.parametrize("timed_out, sent", [(False, "deny"), (True, "timeout")])
def test_a_relayed_no_still_goes_out_after_stop(handler, relayed, timed_out, sent):
    handler.cancelled.set()
    assert handler.resolve_relay_confirmation(False, "c-1", timed_out=timed_out)
    assert relayed.decisions == [sent]


def test_a_saved_grant_answers_no_relayed_prompt_after_stop(handler, relayed):
    handler.cancelled.set()
    assert handler.allow_relay_without_asking("c-1") is False
    assert relayed.decisions == []


def test_a_relayed_every_chat_answer_after_stop_keeps_no_rule(client, handler, relayed):
    handler.cancelled.set()
    resp = _tap(client, "c-1", True)
    assert resp.status_code == 409
    assert "no longer waiting" in resp.json()["detail"]
    assert relayed.decisions == []
    assert saved_grants.saved() == []


# ── An answer lost on its way to the agent ─────────────────────────────────


class _Unreachable(_Sidecar):
    def __init__(self, error):
        super().__init__()
        self.error = error

    def tool_decision(self, *args):
        super().tool_decision(*args)
        raise self.error


LOST = pytest.mark.parametrize(
    "error",
    [SidecarError("the connection dropped"), SidecarHTTPError(500, "it broke")],
    ids=["in transit", "500"],
)


@pytest.fixture
def unreachable(handler, relayed, monkeypatch):
    def fail_with(error):
        handler.active_relay_proxy = _Unreachable(error)
        closed = []
        monkeypatch.setattr(
            handler, "close_active_relay_response", lambda: closed.append(True)
        )
        return closed

    return fail_with


@LOST
@EVERYWHERE
def test_a_lost_yes_is_not_called_a_no_and_stops_the_run(
    client, handler, unreachable, error, everywhere
):
    closed = unreachable(error)
    resp = _tap(client, "c-1", everywhere)
    assert resp.status_code == 502
    assert "may or may not have run" in resp.json()["detail"]
    [resolved] = _events(handler, "permission_resolved")
    assert resolved == {"type": "permission_resolved", "confirm_id": "c-1"}
    assert closed == [True]
    assert _kept(handler) == NOTHING


@LOST
def test_a_lost_no_is_still_a_no_and_stops_the_run(handler, unreachable, error):
    closed = unreachable(error)
    with pytest.raises(SidecarError):
        handler.resolve_relay_confirmation(False, "c-1")
    [resolved] = _events(handler, "permission_resolved")
    assert resolved["approved"] is False
    assert "was not approved" in handler.relay_answer_lost
    assert closed == [True]


@pytest.mark.parametrize("status", [404, 409])
def test_a_refused_yes_did_not_run_and_the_run_goes_on(
    client, handler, unreachable, status
):
    closed = unreachable(SidecarHTTPError(status, "no longer pending"))
    assert _tap(client, "c-1", True).status_code == 409
    [resolved] = _events(handler, "permission_resolved")
    assert resolved["approved"] is False
    assert (closed, handler.relay_answer_lost) == ([], None)
    assert saved_grants.saved() == []


@pytest.mark.parametrize("answered_by", ["the person", "Auto", "a saved rule"])
def test_the_reply_says_what_a_lost_yes_may_have_done(
    handler, monkeypatch, answered_by
):
    from gaia.ui.auto_mode import Verdict
    from gaia.ui.sidecar.profiles import GAIA_PROFILE
    from gaia.ui.sidecar.relay import relay_query

    ended = threading.Event()
    cancels = []

    class _Agent(_Unreachable):
        agent_id = "gaia"

        def query_stream(self, _body, **_kwargs):
            yield {
                "type": "needs_confirmation",
                "action": "run_shell_command",
                "args": CALL[1],
                "summary": "Run it?",
                "confirm_id": "c-1",
                "always_scope": "gh issue list",
            }
            assert ended.wait(5), "the run was left waiting"

        def cancel_query(self, run_id):
            cancels.append(run_id)
            return {}

    monkeypatch.setattr(handler, "close_active_relay_response", ended.set)
    if answered_by == "Auto":
        monkeypatch.setattr(
            handler, "auto_verdict", lambda *_a, **_k: Verdict(True, "")
        )
    elif answered_by == "a saved rule":
        monkeypatch.setattr(saved_grants, "allows", lambda *_a: True)
    agent = _Agent(SidecarError("the connection dropped"))
    turn = threading.Thread(
        target=lambda: relay_query(
            handler,
            agent,
            query="hi",
            context=[],
            profile=GAIA_PROFILE,
            answers_confirmations=True,
            offers_always=True,
        ),
        daemon=True,
    )
    turn.start()
    if answered_by == "the person":
        _until(lambda: handler.relay_confirmation_pending("c-1"))
        with pytest.raises(SidecarError):
            handler.resolve_relay_confirmation(True, "c-1")
    turn.join(5)
    assert not turn.is_alive()
    [said] = _events(handler, "agent_error")
    assert "may or may not have run" in said["content"]
    assert said["fatal"] is True
    assert len(cancels) == 1


# ── Stop while Auto checks a call ──────────────────────────────────────────


@pytest.mark.parametrize("allow", [True, False])
@pytest.mark.parametrize("ends", ["stop", "given up"])
def test_a_call_auto_was_still_checking_does_not_run(handler, monkeypatch, ends, allow):
    from gaia.ui.auto_mode import Verdict

    checking, go_on = threading.Event(), threading.Event()

    def check(*_args, **_kwargs):
        checking.set()
        go_on.wait(5)
        return Verdict(allow, "" if allow else "Not sure.")

    monkeypatch.setattr(handler, "auto_verdict", check)
    worker = _Worker(_ask(handler, timeout=2))
    assert checking.wait(5)
    (handler.cancelled if ends == "stop" else worker.gave_up).set()
    go_on.set()
    assert worker.done() is False
    assert _events(handler, "status", "permission_request") == []


# ── An error in the wait, and an answer the card did not offer ─────────────


@EVERYWHERE
def test_an_error_while_the_model_is_retaken_keeps_no_grant(
    client, handler, everywhere
):
    class _Breaks(_InLine):
        def come_back(self, cancelled):
            super().come_back(cancelled)
            raise RuntimeError("the model server went away")

    line = handler.turn_slot = _Breaks()
    raised = []

    def ask():
        try:
            handler.confirm_tool_execution(*CALL)
        except RuntimeError as exc:
            raised.append(str(exc))

    worker = _Worker(ask)
    _until(lambda: handler.waiting_prompt())
    assert _tap(client, handler.waiting_prompt().confirm_id, everywhere).is_success
    assert line.waiting.wait(5)
    line.go_on.set()
    worker.done()
    assert raised == ["the model server went away"]
    assert _kept(handler) == NOTHING
    assert handler.waiting_on() is None


def test_an_allow_once_card_takes_no_always(handler):
    from gaia.ui.sse_handler import RERUN_QUESTION_ARG

    tool, args = CALL
    asked = {**args, RERUN_QUESTION_ARG: "You declined this. Run it now?"}
    worker = _Worker(lambda: handler.confirm_tool_execution(tool, asked))
    _until(lambda: handler.waiting_prompt())
    confirm_id = handler.waiting_prompt().confirm_id
    assert not handler.resolve_tool_confirmation(
        True, always=True, confirm_id=confirm_id
    )
    assert handler.session_grants() == set()
    assert handler.resolve_tool_confirmation(True, confirm_id=confirm_id) is True
    assert worker.done() is True


# ── A download stopped part-way ────────────────────────────────────────────


@pytest.fixture
def slow_file(monkeypatch):
    """A web client whose file calls ``at`` before each chunk and after the last."""
    from unittest.mock import MagicMock

    from gaia.web.client import WebClient

    web = WebClient()
    web.at = lambda _moment: None
    monkeypatch.setattr(web, "validate_url", lambda _url: None)
    monkeypatch.setattr(web, "_rate_limit_wait", lambda _domain: None)

    def body(**_kwargs):
        yield b"first"
        web.at("part-way")
        yield b"second"
        web.at("at the last chunk")

    web.response = MagicMock(status_code=200, headers={"Content-Type": "text/plain"})
    web.response.iter_content.side_effect = body
    monkeypatch.setattr(web._session, "get", lambda *_a, **_k: web.response)
    return web


@pytest.mark.parametrize("stopped", ["while asked", "part-way", "at the last chunk"])
def test_a_download_stopped_after_its_yes_leaves_no_file(tmp_path, slow_file, stopped):
    from gaia.tool_cancellation import ToolCancelled

    folder = tmp_path / "downloads"
    gave_up = threading.Event()
    slow_file.at = lambda moment: gave_up.set() if moment == stopped else None
    set_tool_cancel_event(gave_up)
    try:
        with pytest.raises(ToolCancelled):
            slow_file.download(
                "https://example.com/notes.txt",
                str(folder),
                on_path_resolved=lambda _path: slow_file.at("while asked"),
            )
    finally:
        set_tool_cancel_event(None)
    assert not folder.exists() or list(folder.iterdir()) == []
    slow_file.response.close.assert_called()


@pytest.mark.parametrize("stopped", ["part-way", "at the last chunk", "never"])
def test_the_download_tool_sees_the_turns_stop_itself(
    handler, tmp_path, slow_file, monkeypatch, stopped
):
    """The agent gives up on a tool a moment after Stop; the file must not land first."""
    from gaia.agents.tools.browser_tools import BrowserToolsMixin

    host, registry = _registered(
        BrowserToolsMixin,
        "register_browser_tools",
        console=handler,
        _web_client=slow_file,
        _path_validator=None,
    )
    monkeypatch.setattr(host, "_download_may_land", lambda *_a: None, raising=False)
    slow_file.at = lambda moment: (
        handler.cancelled.set() if moment == stopped else None
    )
    said = registry["download_file"](
        url="https://example.com/notes.txt", save_to=str(tmp_path / "downloads")
    )
    saved = [p.name for p in tmp_path.rglob("*") if p.is_file()]
    if stopped == "never":
        assert saved == ["notes.txt"], said
    else:
        assert "Stopped" in said
        assert saved == []
