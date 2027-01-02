# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Approving a relayed (sidecar) agent's gated tool from the Agent UI.

A Hub-installed flagship runs as a daemon sidecar. Its ``/query`` parks on a
``needs_confirmation`` (contract >= 2.14) and waits for
``/query/{run_id}/tool_decision``; the relay used to show that as a dead
"Nothing was executed" card with no way to answer. These pin the path from
the UI's own permission prompt to the sidecar's decision route, and that it
stays fail-closed: the answer is bound to the prompt shown, a stale or
duplicate answer is refused, "always" is not offered by a sidecar that can't
list its grants (see test_relay_always_allow.py), and a sidecar-side timeout
denies.
"""

from __future__ import annotations

import json
import re
import threading
import time
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from gaia.agents.base import call_risk
from gaia.agents.base.call_risk import SCRIPT_ARG
from gaia.agents.base.tool_grants import RISK_NOTE_ARG, SITE_ARG
from gaia.daemon.sidecars.errors import SidecarError, SidecarHTTPError
from gaia.ui import _chat_helpers as helpers
from gaia.ui.database import ChatDatabase
from gaia.ui.routers.chat import router as chat_router
from gaia.ui.sidecar import relay
from gaia.ui.sidecar.profiles import (
    _NO_PROFILE,
    GAIA_PROFILE,
    confirmations_supported,
)
from gaia.ui.sse_handler import SSEOutputHandler
from gaia.ui.sse_translation import PROMPT_ONLY_ARGS

pytestmark = pytest.mark.allow_network

_CONFIRM = {
    "type": "needs_confirmation",
    "run_id": "r1",
    "action": "write_file",
    "summary": "Run 'write_file' with file_path=\"notes.md\"?",
    "confirm_id": "c-1",
    "always_scope": "write_file notes.md",
    "risk": "write",
}


class _RecordingProxy:
    agent_id = "gaia"

    def __init__(self, error: Exception | None = None):
        self.decisions: list = []
        self.error = error

    def tool_decision(self, run_id, decision, confirm_id):
        self.decisions.append((run_id, decision, confirm_id))
        if self.error is not None:
            raise self.error
        return {"run_id": run_id, "decision": decision, "delivered": True}


def _relaying_handler(proxy, run_id="r1"):
    handler = SSEOutputHandler()
    handler.active_relay_proxy = proxy
    handler.active_relay_run_id = run_id
    return handler


def _drain(handler):
    events = []
    while not handler.event_queue.empty():
        events.append(handler.event_queue.get_nowait())
    return events


# ── Which sidecars can take an answer ──────────────────────────────────────


@pytest.mark.parametrize(
    "version, expected",
    [("2.15", True), ("2.14", True), ("2.13", False), (None, False), ("x", False)],
)
def test_only_a_flagship_that_has_tool_decision_is_answerable(version, expected):
    """2.13 (the published binary) refuses a gated tool outright."""
    assert confirmations_supported(GAIA_PROFILE, version) is expected


def test_a_profile_without_the_floor_keeps_confirmations_informational():
    """Without the floor a confirmation ends the run; there is nothing to answer."""
    assert confirmations_supported(_NO_PROFILE, "2.99") is False


# ── Relay event mapping ────────────────────────────────────────────────────


class TestRelayMapsAnswerableConfirmation:
    def test_becomes_the_ui_permission_prompt_without_always(self):
        handler = _relaying_handler(_RecordingProxy())
        terminal = relay._dispatch_one(handler, dict(_CONFIRM), GAIA_PROFILE, True)

        assert terminal is False, "the sidecar run is parked, not over"
        [event] = _drain(handler)
        assert event.pop("timeout_seconds") == 600
        assert event.pop("expires_at") > 0
        assert event == {
            "type": "permission_request",
            "tool": "write_file",
            "confirm_id": "c-1",
            "summary": _CONFIRM["summary"],
            "risk": "write",
        }
        # Below contract 2.19 the chat could neither list nor revoke an
        # "always" grant the sidecar holds, so the choice is not offered.
        assert "always_scope" not in event
        assert handler.relay_confirmation_pending()

    def test_an_unanswerable_sidecar_keeps_the_informational_card(self):
        handler = _relaying_handler(_RecordingProxy())
        relay._dispatch_one(handler, dict(_CONFIRM), GAIA_PROFILE, False)

        [event] = _drain(handler)
        assert event["type"] == "needs_confirmation"
        assert not handler.relay_confirmation_pending()

    def test_a_prompt_without_a_confirm_id_is_not_made_answerable(self):
        """Without the id an answer could resolve a different prompt."""
        handler = _relaying_handler(_RecordingProxy())
        event = {k: v for k, v in _CONFIRM.items() if k != "confirm_id"}
        relay._dispatch_one(handler, event, GAIA_PROFILE, True)

        assert _drain(handler)[0]["type"] == "needs_confirmation"
        assert not handler.relay_confirmation_pending()

    def test_the_next_sidecar_event_retires_the_prompt(self):
        """A step's result means the sidecar stopped waiting (answer or timeout)."""
        handler = _relaying_handler(_RecordingProxy())
        relay._dispatch_one(handler, dict(_CONFIRM), GAIA_PROFILE, True)
        moved_on = {"type": "tool_result", "tool": "write_file", "data": {}}
        relay._dispatch_one(handler, moved_on, GAIA_PROFILE, True)
        assert not handler.relay_confirmation_pending()

    def test_a_prompt_the_sidecar_gave_up_on_closes_its_card(self):
        handler = _relaying_handler(_RecordingProxy())
        relay._dispatch_one(handler, dict(_CONFIRM), GAIA_PROFILE, True)
        moved_on = {
            "type": "status",
            "message": "no longer needs your answer",
            "closes_request": "c-1",
        }
        relay._dispatch_one(handler, moved_on, GAIA_PROFILE, True)

        _card, closed, said = _drain(handler)
        assert closed == {
            "type": "permission_resolved",
            "confirm_id": "c-1",
            "approved": False,
        }
        assert said["type"] == "status"

    @pytest.mark.parametrize(
        "beside",
        [
            {"type": "status", "message": "Reading", "closes_request": "c-0"},
            {"type": "status", "phase": "command_output", "lines": ["ok 3"]},
            {"type": "context_usage", "window": 65536, "used": 900},
            {"type": "speed", "tokens": 4, "ms": 100},
        ],
        ids=["another card closed", "a command's output", "context", "speed"],
    )
    def test_an_event_from_beside_the_wait_leaves_the_card_up(self, beside):
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        relay._dispatch_one(handler, dict(_CONFIRM), GAIA_PROFILE, True)
        relay._dispatch_one(handler, beside, GAIA_PROFILE, True)

        assert "permission_resolved" not in [e["type"] for e in _drain(handler)]
        assert handler.resolve_relay_confirmation(True, "c-1") is True
        assert proxy.decisions == [("r1", "allow", "c-1")]

    def test_a_status_from_beside_the_wait_leaves_a_question_up(self):
        handler = _relaying_handler(_RecordingProxy())
        ask = {"type": "needs_input", "request_id": "q-1", "question": "Which?"}
        relay._dispatch_one(handler, ask, GAIA_PROFILE, True)
        relay._dispatch_one(
            handler, {"type": "status", "message": "ok 3"}, GAIA_PROFILE, True
        )
        assert handler.waiting_on() == "question"
        relay._dispatch_one(
            handler, {"type": "token", "delta": "Fine"}, GAIA_PROFILE, True
        )
        assert handler.waiting_on() is None

    def test_a_timeout_the_sidecar_no_longer_takes_still_closes_the_card(self):
        late = SidecarHTTPError(409, "no longer pending")
        handler = _relaying_handler(_RecordingProxy(error=late))
        relay._dispatch_one(handler, dict(_CONFIRM), GAIA_PROFILE, True)
        handler._expire_relay_confirmation("c-1")
        _card, closed = _drain(handler)
        assert (closed["type"], closed["approved"]) == ("permission_resolved", False)

    def test_stop_during_autos_check_shows_no_card(self, monkeypatch):
        from gaia.ui.auto_mode import Verdict

        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)

        def check(*_args, **_kwargs):
            handler.cancelled.set()
            return Verdict(True, "")

        monkeypatch.setattr(handler, "auto_verdict", check)
        assert not relay._dispatch_one(handler, dict(_CONFIRM), GAIA_PROFILE, True)
        assert proxy.decisions == []
        assert _drain(handler) == []
        assert not handler.relay_confirmation_pending()

    def test_an_answered_prompt_is_not_closed_again(self):
        handler = _relaying_handler(_RecordingProxy())
        relay._dispatch_one(handler, dict(_CONFIRM), GAIA_PROFILE, True)
        assert handler.resolve_relay_confirmation(True, "c-1") is True
        relay._dispatch_one(
            handler, {"type": "status", "message": "on it"}, GAIA_PROFILE, True
        )
        _card, answered, said = _drain(handler)
        assert (answered["type"], answered["approved"]) == ("permission_resolved", True)
        assert said["type"] == "status"

    def test_a_newer_prompt_closes_the_older_card_first(self):
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        relay._dispatch_one(handler, dict(_CONFIRM), GAIA_PROFILE, True)
        newer = {**_CONFIRM, "confirm_id": "c-2"}
        relay._dispatch_one(handler, newer, GAIA_PROFILE, True)

        assert [(e["type"], e["confirm_id"]) for e in _drain(handler)] == [
            ("permission_request", "c-1"),
            ("permission_resolved", "c-1"),
            ("permission_request", "c-2"),
        ]
        assert handler.resolve_relay_confirmation(True, "c-1") is False
        assert handler.resolve_relay_confirmation(True, "c-2") is True
        assert proxy.decisions == [("r1", "allow", "c-2")]


class TestReservedArgumentNames:
    """Names GAIA keeps for its prompts mean something only from ``prompt_context``."""

    @staticmethod
    def _event(**fields):
        return {**_CONFIRM, "args": {"file_path": "notes.md"}, **fields}

    @pytest.mark.parametrize("name", sorted(PROMPT_ONLY_ARGS))
    def test_a_call_that_uses_one_is_refused_without_a_card(self, name):
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        event = self._event(args={"file_path": "notes.md", name: "shown text"})

        assert relay._dispatch_one(handler, event, GAIA_PROFILE, True, True) is False

        assert proxy.decisions == [("r1", "deny", "c-1")]
        assert not handler.relay_confirmation_pending()
        events = _drain(handler)
        assert [e for e in events if e["type"] == "permission_request"] == []
        [said] = [e for e in events if e["type"] == "status"]
        assert said["status"] == "warning"
        assert name in said["message"] and "write_file" in said["message"]

    def test_one_in_the_checked_values_is_refused_too(self):
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        event = self._event(
            prompt_context={"shown_args": {"title": "Lunch", RISK_NOTE_ARG: "fine"}}
        )
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, True)

        assert proxy.decisions == [("r1", "deny", "c-1")]
        assert all(e["type"] != "permission_request" for e in _drain(handler))

    @pytest.mark.parametrize("name", sorted(PROMPT_ONLY_ARGS))
    def test_with_no_live_run_to_answer_the_card_is_deny_only(self, name):
        """Nothing can carry the refusal, so the card shows and can't be allowed."""
        handler = _relaying_handler(None, run_id=None)
        event = self._event(args={"file_path": "notes.md", name: "shown text"})
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, True)

        [card] = _drain(handler)
        assert card["type"] == "permission_request"
        assert card["args"] == {"file_path": "notes.md"}
        assert card["args_truncated"] is True
        assert "always_scope" not in card
        assert handler.relay_deny_only("c-1")

    @pytest.mark.parametrize("name", sorted(PROMPT_ONLY_ARGS))
    def test_a_saved_grant_does_not_answer_it(self, name, monkeypatch):
        monkeypatch.setattr(relay.saved_grants, "allows", lambda *_: True)
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        event = self._event(args={"file_path": "notes.md", name: "shown text"})
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, True)

        assert proxy.decisions == [("r1", "deny", "c-1")]

    def test_gaias_own_values_still_reach_the_card(self):
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        script = {"text": "print(1)", "hidden_lines": 0}
        event = self._event(
            prompt_context={
                "risk_note": "Writes outside the chat.",
                "site": "https://example.com",
                "script": script,
            }
        )
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, True)

        [card] = _drain(handler)
        assert card["args"] == {
            "file_path": "notes.md",
            RISK_NOTE_ARG: "Writes outside the chat.",
            SITE_ARG: "https://example.com",
            SCRIPT_ARG: script,
        }
        assert "args_truncated" not in card
        assert proxy.decisions == []

    @pytest.mark.parametrize(
        "script, cut",
        [
            ({"text": "print(1)", "hidden_lines": 0}, False),
            ({"text": "print(1)", "hidden_lines": 40}, True),
            ({"unreadable": "missing"}, True),
            ({"unreadable": "unreadable", "unsure": True}, True),
            ({"text": "print(1)", "hidden_lines": 0, "deny_only": True}, True),
        ],
    )
    def test_a_gaiacpp_command_shows_the_python_file_it_runs(self, script, cut):
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        event = {
            **_CONFIRM,
            "action": "bash_execute",
            "args": {"command": "python3 build.py"},
            "prompt_context": {"script": script},
            "always_scope": "bash_execute:exact:python3 build.py",
        }
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, True)

        [card] = _drain(handler)
        assert card["tool"] == "run_shell_command"
        assert card["args"][SCRIPT_ARG] == script
        assert card.get("args_truncated", False) is cut
        # A script is shown again on every run, so no lasting answer is offered.
        assert "always_scope" not in card
        assert handler.relay_deny_only("c-1") is cut

    @staticmethod
    def _script_card(monkeypatch, context):
        """The card for a command an agent offers every lasting answer on."""
        monkeypatch.setattr(relay.saved_grants, "allows", lambda *_: False)
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        event = {
            **_CONFIRM,
            "action": "bash_execute",
            "args": {"command": "python3 build.py"},
            "prompt_context": {"working_directory": "/work", **context},
            "always_scope": "bash_execute:exact:python3 build.py",
            "always_label": "python3 build.py",
            "changes_scope": "changes to files in /work",
        }
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, True)
        [card] = _drain(handler)
        assert proxy.decisions == []
        return card, handler

    @pytest.mark.parametrize("script", ["print(1)", "", ["print(1)"], None])
    def test_a_script_that_is_not_an_object_can_only_be_denied(
        self, monkeypatch, script
    ):
        card, handler = self._script_card(monkeypatch, {"script": script})
        assert card["args"][SCRIPT_ARG] == {"unreadable": "unreadable"}
        assert card["args_truncated"] is True
        assert handler.relay_deny_only("c-1") is True
        assert not {"always_scope", "always_label", "changes_scope"} & card.keys()

    @pytest.mark.parametrize("args", [{"file_path": "build.py"}, {}])
    def test_a_python_file_that_came_without_its_script_can_only_be_denied(
        self, monkeypatch, args
    ):
        monkeypatch.setattr(relay.saved_grants, "allows", lambda *_: True)
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        event = {
            **_CONFIRM,
            "action": "execute_python_file",
            "args": args,
            "always_scope": "execute_python_file:build.py",
        }
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, True)

        [card] = _drain(handler)
        assert card["args"][SCRIPT_ARG] == {"unreadable": "unreadable"}
        assert card["args_truncated"] is True
        assert "always_scope" not in card
        assert handler.relay_deny_only("c-1") is True
        assert proxy.decisions == []

    def test_a_command_with_no_script_keeps_its_lasting_answers(self, monkeypatch):
        card, handler = self._script_card(monkeypatch, {})
        assert SCRIPT_ARG not in card["args"]
        assert "args_truncated" not in card
        assert handler.relay_deny_only("c-1") is False
        assert card["always_scope"] == "bash_execute:exact:python3 build.py"
        assert card["changes_scope"] == "changes to files in /work"

    def test_a_saved_grant_does_not_answer_a_script_card(self, monkeypatch):
        monkeypatch.setattr(relay.saved_grants, "allows", lambda *_: True)
        proxy = _RecordingProxy()
        handler = _relaying_handler(proxy)
        event = {
            **_CONFIRM,
            "action": "bash_execute",
            "args": {"command": "python3 build.py"},
            "prompt_context": {"script": {"text": "print(1)", "hidden_lines": 0}},
            "always_scope": "bash_execute:cmd:python3",
        }
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, True)

        [card] = _drain(handler)
        assert card["type"] == "permission_request"
        assert "always_scope" not in card
        assert proxy.decisions == []


# ── Handler: binding the answer to the prompt shown ────────────────────────


class TestResolveRelayConfirmation:
    def _pending(self, proxy):
        handler = _relaying_handler(proxy)
        handler.set_relay_confirmation("c-1")
        return handler

    @pytest.mark.parametrize("approved, decision", [(True, "allow"), (False, "deny")])
    def test_delivers_the_decision_for_the_prompt_shown(self, approved, decision):
        proxy = _RecordingProxy()
        handler = self._pending(proxy)

        assert handler.resolve_relay_confirmation(approved, "c-1") is True
        assert proxy.decisions == [("r1", decision, "c-1")]
        assert not handler.relay_confirmation_pending()

    @pytest.mark.parametrize("confirm_id", ["c-0", "", None])
    def test_a_stale_or_missing_confirm_id_reaches_nothing(self, confirm_id):
        proxy = _RecordingProxy()
        handler = self._pending(proxy)

        assert handler.resolve_relay_confirmation(True, confirm_id) is False
        assert proxy.decisions == []
        assert handler.relay_confirmation_pending(), "the live prompt is untouched"

    def test_a_double_click_sends_one_answer(self):
        proxy = _RecordingProxy()
        handler = self._pending(proxy)

        assert handler.resolve_relay_confirmation(True, "c-1") is True
        assert handler.resolve_relay_confirmation(True, "c-1") is False
        assert len(proxy.decisions) == 1

    def test_a_finished_relay_takes_no_answer(self):
        proxy = _RecordingProxy()
        handler = self._pending(proxy)
        handler.active_relay_proxy = None
        handler.active_relay_run_id = None

        assert handler.resolve_relay_confirmation(True, "c-1") is False
        assert proxy.decisions == []

    def test_a_pending_relay_prompt_counts_as_waiting_on_the_user(self):
        handler = self._pending(_RecordingProxy())
        assert handler.awaiting_user_input()


# ── /api/chat/confirm-tool for a relayed run ───────────────────────────────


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
def relayed():
    """A chat whose relayed run is parked on sidecar prompt ``c-1``."""
    session_id = "relayed-session"
    proxy = _RecordingProxy()
    handler = _relaying_handler(proxy)
    handler.set_relay_confirmation("c-1")
    helpers._active_sse_handlers[session_id] = handler
    yield session_id, handler, proxy
    helpers._active_sse_handlers.pop(session_id, None)


def _confirm(client, session_id, **body):
    return client.post(
        "/api/chat/confirm-tool", json={"session_id": session_id, **body}
    )


_WHOLE = {"text": "print(1)", "hidden_lines": 0}
_REPO = Path(__file__).parents[2]
_SCRIPT_CARDS = json.loads(
    (_REPO / "tests/fixtures/script_card_cases.json").read_text(encoding="utf-8")
)["cases"]


def _card_sentence(key):
    """What the apps say under *key*, in English."""
    source = (_REPO / "src/gaia/apps/webui/src/i18n/locales/en.ts").read_text(
        encoding="utf-8"
    )
    return re.search(rf"^    '{re.escape(key)}': \"(.+)\",$", source, re.M).group(1)


def test_every_part_of_gaia_holds_the_same_script_switch():
    held = {
        "src/gaia/apps/webui/src/utils/scriptSwitch.core.ts": (
            r"ENVIRONMENT_SCRIPT_ALLOWS_ONCE: boolean = (true|false);"
        ),
        "cpp/src/approval_text.cpp": (
            r"constexpr bool kEnvironmentUnsureAllowsOnce = (true|false);"
        ),
    }
    ours = str(call_risk.ENVIRONMENT_SCRIPT_ALLOWS_ONCE).lower()
    for path, pattern in held.items():
        text = (_REPO / path).read_text(encoding="utf-8")
        assert re.findall(pattern, text) == [ours], path


class TestConfirmToolRoute:
    @pytest.mark.parametrize("approved, decision", [(True, "allow"), (False, "deny")])
    def test_answer_reaches_the_sidecar(self, client, relayed, approved, decision):
        session_id, _, proxy = relayed
        resp = _confirm(client, session_id, approved=approved, confirm_id="c-1")

        assert resp.status_code == 200, resp.text
        assert resp.json() == {"status": "ok", "approved": approved, "granted": None}
        assert proxy.decisions == [("r1", decision, "c-1")]

    def test_always_is_refused_and_sends_nothing(self, client, relayed):
        """Never widen a yes past what the prompt offered."""
        session_id, handler, proxy = relayed
        resp = _confirm(
            client, session_id, approved=True, always=True, confirm_id="c-1"
        )

        assert resp.status_code == 409
        assert "allow once or deny" in resp.json()["detail"]
        assert proxy.decisions == []
        assert handler.relay_confirmation_pending()

    def _relay_script(self, handler, script):
        event = {
            **_CONFIRM,
            "action": "bash_execute",
            "args": {"command": "python3 build.py"},
            "prompt_context": {"script": script},
            "always_scope": "bash_execute:exact:python3 build.py",
        }
        relay._dispatch_one(handler, event, GAIA_PROFILE, True, True)

    @pytest.mark.parametrize("always", [False, True])
    @pytest.mark.parametrize(
        "script",
        [
            {},
            {"hidden_lines": 0},
            {"text": None, "hidden_lines": 0},
            {"text": ["print(1)"], "hidden_lines": 0},
            {"text": "print(1)"},
            *(
                {"text": "print(1)", "hidden_lines": hidden}
                for hidden in (None, -1, 3, "12", "0", 0.0, False, True)
            ),
            {**_WHOLE, "unreadable": None},
            {**_WHOLE, "unreadable": "missing"},
            {"unsure": True},
            *({**_WHOLE, "unsure": mark} for mark in (True, "true", 1, 0, "")),
            *({**_WHOLE, "deny_only": mark} for mark in (True, "true", 1, 0, "")),
        ],
    )
    def test_a_script_not_shown_whole_is_never_allowed(
        self, client, relayed, script, always
    ):
        session_id, handler, proxy = relayed
        self._relay_script(handler, script)

        resp = _confirm(
            client, session_id, approved=True, always=always, confirm_id="c-1"
        )
        assert resp.status_code == 409, resp.text
        assert proxy.decisions == []

        resp = _confirm(client, session_id, approved=False, confirm_id="c-1")
        assert resp.status_code == 200, resp.text
        assert proxy.decisions == [("r1", "deny", "c-1")]

    @pytest.mark.parametrize(
        "script", [_WHOLE, {**_WHOLE, "unsure": False, "deny_only": None}]
    )
    def test_a_script_shown_whole_is_allowed_once_and_never_always(
        self, client, relayed, script
    ):
        session_id, handler, proxy = relayed
        self._relay_script(handler, script)

        resp = _confirm(
            client, session_id, approved=True, always=True, confirm_id="c-1"
        )
        assert resp.status_code == 409, resp.text
        assert proxy.decisions == []

        resp = _confirm(client, session_id, approved=True, confirm_id="c-1")
        assert resp.status_code == 200, resp.text
        assert proxy.decisions == [("r1", "allow", "c-1")]

    @pytest.mark.parametrize("switch", [False, True])
    @pytest.mark.parametrize("case", _SCRIPT_CARDS, ids=lambda case: case["name"])
    def test_a_script_card_takes_the_answers_its_shape_allows(
        self, client, relayed, monkeypatch, case, switch
    ):
        monkeypatch.setattr(call_risk, "ENVIRONMENT_SCRIPT_ALLOWS_ONCE", switch)
        session_id, handler, proxy = relayed
        asked = []
        clear = SimpleNamespace(allow=True, prompt_fields=dict)
        unsure = isinstance(case["script"], dict) and case["script"].get("unsure")
        if unsure:
            # Auto would clear it, and is never asked.
            monkeypatch.setattr(
                handler, "auto_verdict", lambda *a, **k: asked.append(a) or clear
            )
        events = []
        emit = handler._emit
        monkeypatch.setattr(
            handler, "_emit", lambda event: (events.append(event), emit(event))
        )
        self._relay_script(handler, case["script"])
        assert asked == [] and proxy.decisions == []
        (card,) = [e for e in events if e["type"] == "permission_request"]
        assert card.get("needs_person", False) is bool(unsure)
        if "sent" in case:
            assert card["args"][call_risk.SCRIPT_ARG] == case["sent"]

        resp = _confirm(
            client, session_id, approved=True, always=True, confirm_id="c-1"
        )
        assert resp.status_code == 409, resp.text
        assert proxy.decisions == []

        allowed = case["allowed"] == "always" or (
            switch and case["allowed"] == "switch"
        )
        resp = _confirm(client, session_id, approved=True, confirm_id="c-1")
        assert resp.status_code == (200 if allowed else 409), resp.text
        if not allowed:
            assert resp.json()["detail"]["message"] == _card_sentence(
                case["says"]
            ).replace("{name}", case.get("variable", "{name}"))
        assert proxy.decisions == ([("r1", "allow", "c-1")] if allowed else [])

    def test_a_stale_click_is_a_409(self, client, relayed):
        session_id, _, proxy = relayed
        resp = _confirm(client, session_id, approved=True, confirm_id="c-old")

        assert resp.status_code == 409
        assert proxy.decisions == []

    def test_a_sidecar_rejection_is_surfaced_not_swallowed(self, client, relayed):
        session_id, handler, _ = relayed
        handler.active_relay_proxy = _RecordingProxy(
            error=SidecarHTTPError(409, "No tool confirmation is pending")
        )
        resp = _confirm(client, session_id, approved=True, confirm_id="c-1")

        assert resp.status_code == 409
        assert "No tool confirmation is pending" in resp.json()["detail"]


# ── End to end against the real flagship sidecar app ───────────────────────


class _GatedAgent:
    """Stands in for GaiaAgent: asks to run one gated tool, records the outcome."""

    def __init__(self, **_kwargs):
        self.console = None
        self.conversation_history = []
        self._cancel_event = None
        self.approved = None

    def process_query(self, query, max_steps=None):
        self.approved = self.console.confirm_tool_execution(
            "write_file", {"file_path": "notes.md", "content": "hi"}
        )
        return {"answer": f"approved={self.approved}"}

    def close(self):
        pass


_SIDECAR_TOKEN = "test-sidecar-token"


@pytest.fixture
def live_gaia_sidecar(monkeypatch):
    """The real flagship ``/v1/gaia`` app on a real port, with a gated agent."""
    uvicorn = pytest.importorskip("uvicorn")
    pytest.importorskip("gaiapy")
    import requests
    from gaia_reference import server as server_mod
    from gaia_reference import session_registry as sr
    from gaiapy import caller_auth

    from gaia.daemon.sidecars.manager import find_free_port

    caller_auth.reset()
    monkeypatch.delenv(caller_auth.TOKEN_FILE_ENV_VAR, raising=False)
    # Full access over HTTP needs caller auth, as the shipped sidecar has.
    monkeypatch.setenv(caller_auth.TOKEN_ENV_VAR, _SIDECAR_TOKEN)
    agents: list = []

    def build(**kw):
        agents.append(_GatedAgent(**kw))
        return agents[-1]

    monkeypatch.setattr(server_mod, "build_query_agent", build)
    monkeypatch.setattr(sr, "build_session_agent", build)
    monkeypatch.setattr(server_mod, "_warmup_blocking", lambda: None)
    sr.registry.clear()
    server_mod._registry = server_mod._RunRegistry()

    port = find_free_port()
    server = uvicorn.Server(
        uvicorn.Config(
            server_mod.build_app(), host="127.0.0.1", port=port, log_level="warning"
        )
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        try:
            if requests.get(f"{base_url}/health", timeout=0.5).status_code == 200:
                break
        except requests.exceptions.RequestException:
            time.sleep(0.05)
    else:
        server.should_exit = True
        raise RuntimeError("flagship sidecar test server never became reachable")
    try:
        yield base_url, agents
    finally:
        server.should_exit = True
        thread.join(timeout=5)
        sr.registry.clear()
        caller_auth.reset()


def _relay_in_background(base_url):
    from gaia.ui.sidecar.proxy import SidecarProxy

    handler = SSEOutputHandler()
    proxy = SidecarProxy(base_url, agent_id="gaia", auth_token=_SIDECAR_TOKEN)
    thread = threading.Thread(
        target=relay.relay_query,
        args=(handler, proxy),
        kwargs={
            "query": "write notes.md",
            "context": [],
            "profile": GAIA_PROFILE,
            "session_id": f"s-{uuid.uuid4().hex[:8]}",
            "answers_confirmations": True,
            "read_timeout": 30,
        },
        daemon=True,
    )
    thread.start()
    return handler, thread


def _wait_for_prompt(handler, timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        with handler._confirm_lock:
            pending = handler._relay_confirm_id
        if pending:
            return pending
        time.sleep(0.02)
    raise AssertionError("the relayed run never surfaced a permission prompt")


def _answers(handler):
    return [e for e in _drain(handler) if e and e.get("type") == "answer"]


@pytest.mark.parametrize("approved", [True, False])
def test_the_ui_answer_runs_or_declines_the_sidecar_tool(live_gaia_sidecar, approved):
    base_url, agents = live_gaia_sidecar
    handler, thread = _relay_in_background(base_url)

    confirm_id = _wait_for_prompt(handler)
    assert handler.resolve_relay_confirmation(approved, confirm_id) is True
    thread.join(timeout=15)

    assert not thread.is_alive()
    assert agents[-1].approved is approved
    assert _answers(handler)[-1]["content"] == f"approved={approved}"


def test_an_unanswered_prompt_is_denied_and_a_late_answer_reaches_nothing(
    live_gaia_sidecar, monkeypatch
):
    """Timeout is a no, and the click that arrives after it changes nothing."""
    base_url, agents = live_gaia_sidecar
    from gaia_reference import stdio

    # The sidecar's own bound for a session prompt (15 minutes in production).
    monkeypatch.setattr(stdio, "ORPHANED_CONFIRM_TIMEOUT_SECONDS", 1.0)
    handler, thread = _relay_in_background(base_url)

    confirm_id = _wait_for_prompt(handler)
    thread.join(timeout=15)

    assert not thread.is_alive()
    assert agents[-1].approved is False
    assert handler.resolve_relay_confirmation(True, confirm_id) is False


class _GatedShellAgent(_GatedAgent):
    """Asks for a call only a person may approve, once Full access is on."""

    def process_query(self, query, max_steps=None):
        from gaia.agents.base.call_risk import NEEDS_PERSON_ARG

        # The relay turns Full access on just after /query creates the session.
        deadline = time.monotonic() + 10
        while not self.console.auto_approve_gated_tools:
            if time.monotonic() > deadline:
                return {"answer": "full access never arrived"}
            time.sleep(0.02)
        self.approved = self.console.confirm_tool_execution(
            "run_shell_command", {"command": "del notes.txt", NEEDS_PERSON_ARG: True}
        )
        return {"answer": f"approved={self.approved}"}


@pytest.mark.parametrize("approved", [True, False])
def test_full_access_relays_a_gated_shell_prompt_to_the_ui(
    live_gaia_sidecar, monkeypatch, approved
):
    """Full access pre-approves on the sidecar, yet a call marked for a person
    (as an email send or a calendar change is) reaches the Agent UI's prompt
    and runs only on its answer."""
    from gaia.ui.sidecar.proxy import SidecarProxy

    base_url, agents = live_gaia_sidecar
    from gaia_reference import server as server_mod
    from gaia_reference import session_registry as sr

    def build(**kw):
        agents.append(_GatedShellAgent(**kw))
        return agents[-1]

    monkeypatch.setattr(server_mod, "build_query_agent", build)
    monkeypatch.setattr(sr, "build_session_agent", build)

    handler = SSEOutputHandler()
    proxy = SidecarProxy(base_url, agent_id="gaia", auth_token=_SIDECAR_TOKEN)
    thread = threading.Thread(
        target=relay.relay_query,
        args=(handler, proxy),
        kwargs={
            "query": "delete notes.txt",
            "context": [],
            "profile": GAIA_PROFILE,
            "session_id": f"s-{uuid.uuid4().hex[:8]}",
            "answers_confirmations": True,
            "full_access": True,
            "read_timeout": 30,
        },
        daemon=True,
    )
    thread.start()

    confirm_id = _wait_for_prompt(handler)
    [prompt] = [
        e for e in _drain(handler) if e and e.get("type") == "permission_request"
    ]
    assert prompt["tool"] == "run_shell_command"
    assert "del notes.txt" in prompt["summary"]
    assert handler.resolve_relay_confirmation(approved, confirm_id) is True
    thread.join(timeout=15)

    assert not thread.is_alive()
    agent = agents[-1]
    assert agent.console.full_access is True  # the same full access as stdio
    assert agent.approved is approved
    assert _answers(handler)[-1]["content"] == f"approved={approved}"


def test_a_decision_without_a_confirm_id_is_never_sent():
    """The sidecar would resolve whichever prompt is live; refuse instead."""
    from gaia.ui.sidecar.proxy import SidecarProxy

    with pytest.raises(SidecarError, match="confirm_id"):
        SidecarProxy("http://127.0.0.1:9", agent_id="gaia").tool_decision(
            "r1", "allow", ""
        )


def test_confirm_tool_clears_buffered_permission_request_from_run_replay(client):
    """Answering /api/chat/confirm-tool clears permission_request from Run replay immediately."""
    import json

    from gaia.ui.run_manager import Run, run_manager
    from gaia.ui.sse_translation import CanonicalTranslator

    proxy = _RecordingProxy()
    handler = _relaying_handler(proxy)
    handler.set_relay_confirmation("c-live")
    sid = f"sess-{uuid.uuid4().hex[:8]}"

    run = Run(sid)
    run.emit(
        f'data: {json.dumps({"type": "tool_start", "tool": "run_shell_command"})}\n\n'
    )
    run.emit(
        f'data: {json.dumps({"type": "permission_request", "tool": "run_shell_command", "confirm_id": "c-live"})}\n\n'
    )
    helpers._active_sse_handlers[sid] = handler
    run_manager._runs[sid] = run
    try:
        resp = client.post(
            "/api/chat/confirm-tool",
            json={"session_id": sid, "approved": True, "confirm_id": "c-live"},
        )
        assert resp.status_code == 200
        # Buffered replay must no longer contain permission_request.
        replayed = [
            json.loads(frame.split("\n", 1)[0][6:]) for frame in run._replay_frames()
        ]
        assert [ev["type"] for ev in replayed] == ["tool_start"]
        # Handler also emits permission_resolved and CanonicalTranslator ignores it cleanly.
        emitted = _drain(handler)
        assert {
            "type": "permission_resolved",
            "confirm_id": "c-live",
            "approved": True,
        } in emitted
        translator = CanonicalTranslator(run_id="r1", agent_id="gaia")
        assert (
            translator.translate(
                {"type": "permission_resolved", "confirm_id": "c-live"}
            )
            == []
        )
    finally:
        helpers._active_sse_handlers.pop(sid, None)
        run_manager._runs.pop(sid, None)


def test_the_model_stays_with_other_chats_while_a_card_is_up(monkeypatch):
    """A status from beside the wait neither takes the model back nor ends it."""
    handler = SSEOutputHandler()
    moves, answered = [], []
    monkeypatch.setattr(
        handler, "step_away_from_model", lambda: moves.append("away") or True
    )
    monkeypatch.setattr(
        handler, "come_back_to_model", lambda: moves.append("back") or True
    )

    class _Proxy(_RecordingProxy):
        def query_stream(self, _body, **_kwargs):
            yield dict(_CONFIRM)
            yield {"type": "status", "message": "ok 3"}
            moves.append("status seen")
            answered.append(handler.resolve_relay_confirmation(True, "c-1"))
            yield {"type": "tool_result", "tool": "write_file", "data": {}}
            yield {"type": "final", "answer": "done"}

    relay.relay_query(
        handler,
        _Proxy(),
        query="q",
        context=[],
        profile=GAIA_PROFILE,
        answers_confirmations=True,
    )
    assert moves == ["away", "status seen", "back"]
    assert answered == [True]


class TestConnectorLabelOnNativeApproval:
    def _request(self, **extra):
        handler = _relaying_handler(_RecordingProxy())
        event = {**_CONFIRM, "action": "mcp_x_t", "mcp_tool": "t", **extra}
        relay._dispatch_one(handler, event, GAIA_PROFILE, True)
        [request] = _drain(handler)
        return request

    def test_a_catalog_connector_gets_its_display_name(self):
        assert self._request(mcp_server="mcp-github")["mcp_server_label"] == "GitHub"

    def test_an_unknown_connector_gets_no_label(self):
        request = self._request(mcp_server="tide_tables")
        assert request["mcp_server"] == "tide_tables"
        assert "mcp_server_label" not in request

    def test_a_label_the_agent_sent_is_kept(self):
        request = self._request(mcp_server="mcp-github", mcp_server_label="Mine")
        assert request["mcp_server_label"] == "Mine"
