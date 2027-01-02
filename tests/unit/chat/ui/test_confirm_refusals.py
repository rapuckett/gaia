# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The PC refuses an allow it can't stand behind, whatever client sends it.

A prompt that shows only part of what it would run (arguments cut short, a
script over the shown cap or unreadable) can only be denied, and an allow must
name the prompt it answers.
"""

from __future__ import annotations

import threading
import time

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from gaia.agents.base import call_risk
from gaia.agents.base.call_risk import RERUN_QUESTION_ARG, SCRIPT_ARG, script_cut
from gaia.ui import _chat_helpers as helpers
from gaia.ui.database import ChatDatabase
from gaia.ui.routers.chat import APPROVAL_NEEDS_ID, REQUEST_CUT_SHORT
from gaia.ui.routers.chat import router as chat_router
from gaia.ui.sidecar import relay
from gaia.ui.sidecar.profiles import GAIA_PROFILE
from gaia.ui.sse_handler import SSEOutputHandler

SESSION = "refusal-session"


class _RecordingProxy:
    agent_id = "gaia"

    def __init__(self):
        self.decisions: list = []

    def tool_decision(self, run_id, decision, confirm_id):
        self.decisions.append((run_id, decision, confirm_id))
        return {"run_id": run_id, "decision": decision, "delivered": True}


@pytest.fixture
def client():
    db = ChatDatabase(":memory:")
    app = FastAPI()
    app.include_router(chat_router)
    app.state.db = db
    app.state.session_locks = {}
    yield TestClient(app)
    db.close()


@pytest.fixture
def registered():
    def register(handler):
        helpers._active_sse_handlers[SESSION] = handler
        return handler

    yield register
    helpers._active_sse_handlers.pop(SESSION, None)


def _confirm(client, **body):
    return client.post("/api/chat/confirm-tool", json={"session_id": SESSION, **body})


def _relayed(event_extra):
    proxy = _RecordingProxy()
    handler = SSEOutputHandler()
    handler.active_relay_proxy = proxy
    handler.active_relay_run_id = "r1"
    event = {
        "type": "needs_confirmation",
        "run_id": "r1",
        "action": "run_shell_command",
        "summary": "Run this command?",
        "confirm_id": "c-1",
        "args": {"command": "echo " + "x" * 100},
        **event_extra,
    }
    relay._dispatch_one(handler, event, GAIA_PROFILE, True)
    return handler, proxy


class _Waiting:
    """An in-process agent thread parked on one prompt."""

    def __init__(self, tool, args):
        self.handler = SSEOutputHandler()
        self.result = None
        self.thread = threading.Thread(
            target=lambda: setattr(
                self, "result", self.handler.confirm_tool_execution(tool, args)
            )
        )
        self.thread.start()
        deadline = time.time() + 5
        while self.handler._confirm_id is None and time.time() < deadline:
            time.sleep(0.02)
        assert self.handler._confirm_id is not None

    @property
    def confirm_id(self):
        return self.handler._confirm_id

    def finish(self):
        if self.thread.is_alive():
            self.handler.resolve_tool_confirmation(False)
        self.thread.join(timeout=3)
        assert not self.thread.is_alive()


OVER_CAP = {"file_path": "big.py", SCRIPT_ARG: {"text": "a = 1", "hidden_lines": 9}}
UNREADABLE = {"file_path": "gone.py", SCRIPT_ARG: {"unreadable": "missing"}}
FILE_IN_DOUBT = {"unreadable": "unreadable", "unsure": True, "unsure_reason": "file"}
TOO_LONG = REQUEST_CUT_SHORT["message"]


class TestScriptCut:
    @pytest.mark.parametrize(
        "args, cut",
        [
            (OVER_CAP, True),
            (UNREADABLE, True),
            ({SCRIPT_ARG: {"text": "a = 1", "hidden_lines": 0}}, False),
            ({SCRIPT_ARG: {"text": "a = 1", "hidden_lines": False}}, True),
            ({SCRIPT_ARG: {"text": "a = 1", "hidden_lines": True}}, True),
            ({"command": "ls"}, False),
            (None, False),
        ],
    )
    def test_reads_whether_the_card_shows_all_of_the_script(self, args, cut):
        assert script_cut(args) is cut

    @pytest.mark.parametrize("hidden", [False, True])
    def test_a_count_of_lines_is_a_number(self, hidden):
        args = {SCRIPT_ARG: {"text": "a = 1", "hidden_lines": hidden}}
        assert call_risk.script_refusal(args) == call_risk.SCRIPT_CANT_READ


class TestRelayedCutRequest:
    @pytest.mark.parametrize(
        "extra, why",
        [
            ({"args_truncated": True}, TOO_LONG),
            ({"prompt_context": {"script": OVER_CAP[SCRIPT_ARG]}}, TOO_LONG),
            (
                {"prompt_context": {"script": UNREADABLE[SCRIPT_ARG]}},
                call_risk.SCRIPT_CANT_READ,
            ),
            (
                {"args_truncated": True, "prompt_context": {"script": FILE_IN_DOUBT}},
                call_risk.SCRIPT_UNSURE,
            ),
        ],
        ids=["args cut", "script over cap", "script unreadable", "file in doubt"],
    )
    def test_allow_is_a_409_and_reaches_nothing(self, client, registered, extra, why):
        handler, proxy = _relayed(extra)
        registered(handler)
        for always in (False, True):
            resp = _confirm(client, approved=True, always=always, confirm_id="c-1")
            assert resp.status_code == 409, resp.text
            assert resp.json()["detail"] == {**REQUEST_CUT_SHORT, "message": why}
        assert proxy.decisions == []
        assert handler.relay_confirmation_pending("c-1")

    def test_deny_still_reaches_the_sidecar(self, client, registered):
        handler, proxy = _relayed({"args_truncated": True})
        registered(handler)
        resp = _confirm(client, approved=False, confirm_id="c-1")
        assert resp.status_code == 200, resp.text
        assert proxy.decisions == [("r1", "deny", "c-1")]

    def test_the_handler_refuses_an_allow_even_without_the_route(self):
        handler, proxy = _relayed({"args_truncated": True})
        assert handler.resolve_relay_confirmation(True, "c-1") is False
        assert proxy.decisions == []

    def test_a_whole_request_is_still_allowed(self, client, registered):
        handler, proxy = _relayed({})
        registered(handler)
        resp = _confirm(client, approved=True, confirm_id="c-1")
        assert resp.status_code == 200, resp.text
        assert proxy.decisions == [("r1", "allow", "c-1")]


class TestInProcessCutScript:
    @pytest.mark.parametrize(
        "args, why",
        [(OVER_CAP, TOO_LONG), (UNREADABLE, call_risk.SCRIPT_CANT_READ)],
        ids=["over cap", "unreadable"],
    )
    def test_allow_is_a_409_and_the_prompt_keeps_waiting(
        self, client, registered, args, why
    ):
        waiting = _Waiting("execute_python_file", args)
        registered(waiting.handler)
        try:
            resp = _confirm(client, approved=True, confirm_id=waiting.confirm_id)
            assert resp.status_code == 409, resp.text
            assert resp.json()["detail"] == {**REQUEST_CUT_SHORT, "message": why}
            assert waiting.thread.is_alive()
            assert waiting.handler.resolve_tool_confirmation(True) is False
        finally:
            waiting.finish()
        assert waiting.result is False

    def test_deny_ends_it(self, client, registered):
        waiting = _Waiting("execute_python_file", OVER_CAP)
        registered(waiting.handler)
        resp = _confirm(client, approved=False, confirm_id=waiting.confirm_id)
        assert resp.status_code == 200, resp.text
        waiting.finish()
        assert waiting.result is False


def _prompt_event(handler, confirm_id):
    """The request the PC sent the apps for *confirm_id*."""
    deadline = time.time() + 5
    while time.time() < deadline:
        while not handler.event_queue.empty():
            event = handler.event_queue.get_nowait()
            if event and event.get("confirm_id") == confirm_id:
                return event
        time.sleep(0.02)
    raise AssertionError(f"no prompt was sent for {confirm_id}")


class TestCutScriptIsFlaggedToTheApps:
    """A client that knows only ``args_truncated`` still offers Deny alone."""

    @pytest.mark.parametrize(
        "args", [OVER_CAP, UNREADABLE], ids=["over cap", "unreadable"]
    )
    def test_in_process(self, args):
        waiting = _Waiting("execute_python_file", args)
        try:
            event = _prompt_event(waiting.handler, waiting.confirm_id)
        finally:
            waiting.finish()
        assert event["type"] == "permission_request"
        assert event["args_truncated"] is True

    @pytest.mark.parametrize(
        "script",
        [OVER_CAP[SCRIPT_ARG], UNREADABLE[SCRIPT_ARG]],
        ids=["over cap", "unreadable"],
    )
    def test_relayed(self, script):
        handler, _ = _relayed({"prompt_context": {"script": script}})
        assert _prompt_event(handler, "c-1")["args_truncated"] is True

    def test_a_whole_script_is_not_flagged(self):
        waiting = _Waiting(
            "execute_python_file",
            {"file_path": "ok.py", SCRIPT_ARG: {"text": "a = 1", "hidden_lines": 0}},
        )
        try:
            event = _prompt_event(waiting.handler, waiting.confirm_id)
        finally:
            waiting.finish()
        assert "args_truncated" not in event
        handler, _ = _relayed({})
        assert "args_truncated" not in _prompt_event(handler, "c-1")


class TestApprovalNeedsId:
    def test_an_allow_without_an_id_is_a_422(self, client, registered):
        waiting = _Waiting("run_shell_command", {"command": "ls"})
        registered(waiting.handler)
        try:
            for always in (False, True):
                resp = _confirm(client, approved=True, always=always)
                assert resp.status_code == 422, resp.text
                assert resp.json()["detail"] == APPROVAL_NEEDS_ID
            assert waiting.thread.is_alive()
        finally:
            waiting.finish()

    def test_a_relayed_allow_without_an_id_is_a_422(self, client, registered):
        handler, proxy = _relayed({})
        registered(handler)
        resp = _confirm(client, approved=True)
        assert resp.status_code == 422, resp.text
        assert resp.json()["detail"] == APPROVAL_NEEDS_ID
        assert proxy.decisions == []

    def test_a_deny_without_an_id_still_works(self, client, registered):
        waiting = _Waiting("run_shell_command", {"command": "ls"})
        registered(waiting.handler)
        resp = _confirm(client, approved=False)
        assert resp.status_code == 200, resp.text
        waiting.finish()
        assert waiting.result is False

    def test_an_allow_with_its_id_still_works(self, client, registered):
        waiting = _Waiting("run_shell_command", {"command": "ls"})
        registered(waiting.handler)
        resp = _confirm(client, approved=True, confirm_id=waiting.confirm_id)
        assert resp.status_code == 200, resp.text
        waiting.finish()
        assert waiting.result is True


ALWAYS_FIELDS = ("always_scope", "always_label", "changes_scope")


class TestDenyOnlyOffersNoAlways:
    """A prompt that can only be denied never offers "always"."""

    @pytest.mark.parametrize(
        "args", [OVER_CAP, UNREADABLE], ids=["over cap", "unreadable"]
    )
    def test_in_process(self, args):
        waiting = _Waiting("execute_python_file", args)
        try:
            event = _prompt_event(waiting.handler, waiting.confirm_id)
        finally:
            waiting.finish()
        assert event["args_truncated"] is True
        assert not any(field in event for field in ALWAYS_FIELDS), event

    def test_in_process_whole_script_still_offers_always(self):
        waiting = _Waiting(
            "execute_python_file",
            {"file_path": "ok.py", SCRIPT_ARG: {"text": "a = 1", "hidden_lines": 0}},
        )
        try:
            event = _prompt_event(waiting.handler, waiting.confirm_id)
        finally:
            waiting.finish()
        assert event.get("always_scope")

    @pytest.mark.parametrize(
        "extra",
        [
            {"args_truncated": True},
            {"prompt_context": {"script": OVER_CAP[SCRIPT_ARG]}},
            {"prompt_context": {"script": UNREADABLE[SCRIPT_ARG]}},
        ],
        ids=["args cut", "script over cap", "script unreadable"],
    )
    def test_relayed(self, extra):
        handler = SSEOutputHandler()
        handler.active_relay_proxy = _RecordingProxy()
        handler.active_relay_run_id = "r1"
        event = {
            "type": "needs_confirmation",
            "run_id": "r1",
            "action": "run_shell_command",
            "summary": "Run this command?",
            "confirm_id": "c-1",
            "args": {"command": "echo hi"},
            "always_scope": "echo",
            "always_label": "running echo",
            "changes_scope": "everything",
            **extra,
        }
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, offers_always=True)
        request = _prompt_event(handler, "c-1")
        assert request["args_truncated"] is True
        assert not any(field in request for field in ALWAYS_FIELDS), request
        assert handler.relay_always_scope("c-1") is None
        assert handler.relay_always_scope("c-1", changes=True) is None

    def test_relayed_whole_request_still_offers_always(self):
        handler = SSEOutputHandler()
        handler.active_relay_proxy = _RecordingProxy()
        handler.active_relay_run_id = "r1"
        event = {
            "type": "needs_confirmation",
            "run_id": "r1",
            "action": "run_shell_command",
            "summary": "Run this command?",
            "confirm_id": "c-1",
            "args": {"command": "echo hi"},
            "always_scope": "echo",
        }
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, offers_always=True)
        assert _prompt_event(handler, "c-1")["always_scope"] == "echo"

    def test_a_saved_grant_does_not_answer_a_relayed_cut_request(self, monkeypatch):
        monkeypatch.setattr(relay.saved_grants, "allows", lambda tool, scope: True)
        handler, proxy = _relayed(
            {"always_scope": "echo", "args_truncated": True},
        )
        assert proxy.decisions == []
        assert handler.relay_confirmation_pending("c-1")
        whole, whole_proxy = _relayed({"always_scope": "echo"})
        assert whole_proxy.decisions == [("r1", "allow", "c-1")]


class TestAGrantDoesNotCoverACutScript:
    """An "always" for running Python files never runs a script nobody saw."""

    def _granted(self):
        handler = SSEOutputHandler()
        assert handler.grant_call_for_session(
            "execute_python_file", {"file_path": "ok.py"}
        )
        return handler

    @pytest.mark.parametrize(
        "args", [OVER_CAP, UNREADABLE], ids=["over cap", "missing"]
    )
    def test_the_cut_script_is_asked_about_and_deny_only(self, args):
        handler = self._granted()
        assert handler.call_is_granted("execute_python_file", args) is False
        assert handler.confirm_tool_execution("execute_python_file", args, 0.3) is False
        [event] = [
            e
            for e in list(handler.event_queue.queue)
            if e and e.get("type") == "permission_request"
        ]
        assert event["args_truncated"] is True
        assert not any(field in event for field in ALWAYS_FIELDS)

    def test_a_whole_script_still_runs_unasked(self):
        handler = self._granted()
        whole = {"file_path": "ok.py", SCRIPT_ARG: {"text": "a = 1", "hidden_lines": 0}}
        assert handler.confirm_tool_execution("execute_python_file", whole, 0.3)
        assert handler.event_queue.empty()


def test_asking_leaves_the_callers_arguments_as_they_were():
    handler = SSEOutputHandler()
    handler.confirm_timeout_seconds = 0.1
    args = {"command": "git fetch", RERUN_QUESTION_ARG: "Run it again?"}

    handler.confirm_tool_execution("run_shell_command", args)

    assert args == {"command": "git fetch", RERUN_QUESTION_ARG: "Run it again?"}
    asked = handler.event_queue.get_nowait()
    while asked["type"] != "permission_request":
        asked = handler.event_queue.get_nowait()
    assert asked["rerun_question"] == "Run it again?"
    assert RERUN_QUESTION_ARG not in asked["args"]
