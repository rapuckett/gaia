# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Two prompts in one turn: each keeps its own answer, and only one is ever open."""

from __future__ import annotations

import threading
import time

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from gaia.agents.base.tool_grants import SEND_IMAGE_PROMPT_TOOL
from gaia.ui import _chat_helpers as helpers
from gaia.ui import permissions
from gaia.ui.database import ChatDatabase
from gaia.ui.routers.chat import router as chat_router
from gaia.ui.sse_handler import SSEOutputHandler

SHELL = ("run_shell_command", {"command": "gh issue list --limit 5"})
IMAGE = (SEND_IMAGE_PROMPT_TOOL, {"path": "/tmp/a.png", "question": "what is it?"})
ORDERS = pytest.mark.parametrize(
    "first, second",
    [(IMAGE, SHELL), (SHELL, IMAGE)],
    ids=["image first", "shell first"],
)


class _Asking:
    """A tool's thread waiting on one prompt."""

    def __init__(self, handler, call, timeout=30):
        self.result = "waiting"
        self.error = None
        self.reason = ""
        self.timed_out = None

        def ask():
            try:
                self.result = handler.confirm_tool_execution(*call, timeout=timeout)
                self.reason = handler.confirmation_denied_reason(call[0])
                self.timed_out = handler.confirmation_timed_out(call[0])
            except Exception as exc:  # noqa: BLE001 - reported by done()
                self.error = exc

        self.thread = threading.Thread(target=ask, daemon=True)
        self.thread.start()

    def done(self):
        self.thread.join(5)
        assert not self.thread.is_alive(), "still waiting"
        assert self.error is None, repr(self.error)
        return self.result


@pytest.fixture
def handler():
    h = SSEOutputHandler()
    yield h
    h.cancelled.set()


def _events(handler):
    with handler.event_queue.mutex:
        return [e for e in handler.event_queue.queue if e]


def _cards(handler):
    return [
        e["confirm_id"] for e in _events(handler) if e["type"] == "permission_request"
    ]


def _open(handler, call, **kwargs):
    """Ask *call* and return its thread and its card's id, once the card is out."""
    before = len(_cards(handler))
    asking = _Asking(handler, call, **kwargs)
    deadline = time.monotonic() + 5
    while len(_cards(handler)) == before and time.monotonic() < deadline:
        time.sleep(0.01)
    return asking, _cards(handler)[before]


def _shown(handler):
    """The card an app is left showing: it keeps one, and closes it on a resolve."""
    card = None
    for event in _events(handler):
        if event["type"] == "permission_request":
            card = event["confirm_id"]
        elif event["type"] in ("permission_resolved", "tool_start", "tool_end"):
            card = None
    return card


@ORDERS
@pytest.mark.parametrize("answer", [True, False], ids=["allow", "deny"])
def test_an_answer_reaches_only_the_prompt_it_names(handler, first, second, answer):
    one, _ = _open(handler, first)
    two, second_id = _open(handler, second)
    assert handler.resolve_tool_confirmation(answer, confirm_id=second_id) is True
    assert one.done() is False
    assert two.done() is answer


@ORDERS
@pytest.mark.parametrize("answer", [True, False], ids=["allow", "deny"])
def test_a_replaced_prompt_is_a_no_and_takes_no_answer(handler, first, second, answer):
    one, first_id = _open(handler, first)
    two, second_id = _open(handler, second)
    assert one.done() is False
    assert handler.resolve_tool_confirmation(answer, confirm_id=first_id) is False
    time.sleep(0.6)
    assert two.result == "waiting", "the first prompt's answer ended the second"
    assert handler.waiting_on() == "permission"
    assert handler.resolve_tool_confirmation(True, confirm_id=second_id) is True
    assert two.done() is True


@ORDERS
def test_a_replaced_prompt_is_not_called_the_users_no(handler, first, second):
    one, _ = _open(handler, first)
    _open(handler, second)
    assert one.done() is False
    assert one.timed_out is True
    assert "another request" in one.reason


@ORDERS
def test_the_apps_are_left_with_the_card_that_is_waiting(handler, first, second):
    one, first_id = _open(handler, first)
    _two, second_id = _open(handler, second)
    one.done()
    events = [
        (e["type"], e.get("confirm_id"), e.get("approved"))
        for e in _events(handler)
        if e["type"].startswith("permission_")
    ]
    assert events == [
        ("permission_request", first_id, None),
        ("permission_resolved", first_id, False),
        ("permission_request", second_id, None),
    ]
    assert _shown(handler) == second_id


def test_prompts_raised_at_once_leave_one_open_and_shown(handler):
    asking = [_Asking(handler, SHELL if n % 2 else IMAGE) for n in range(12)]
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if sum(a.thread.is_alive() for a in asking) == 1 and len(_cards(handler)) == 12:
            break
        time.sleep(0.02)
    live = _shown(handler)
    assert live is not None
    assert handler.resolve_tool_confirmation(True, confirm_id=live) is True
    assert sorted(a.done() for a in asking) == [False] * 11 + [True]


@ORDERS
def test_stop_ends_every_prompt_as_a_no(handler, first, second):
    one, first_id = _open(handler, first)
    two, second_id = _open(handler, second)
    handler.cancelled.set()
    for confirm_id in (first_id, second_id, None):
        assert handler.resolve_tool_confirmation(True, confirm_id=confirm_id) is False
    assert (one.done(), two.done()) == (False, False)
    assert handler.waiting_on() is None


def test_a_yes_after_stop_grants_nothing(handler):
    one, confirm_id = _open(handler, SHELL)
    handler.cancelled.set()
    assert not handler.resolve_tool_confirmation(
        True, always=True, confirm_id=confirm_id
    )
    assert one.done() is False
    assert handler.session_grants() == set()


def test_an_expired_prompt_takes_no_answer(handler):
    one, confirm_id = _open(handler, SHELL, timeout=0.3)
    assert one.done() is False
    assert handler.resolve_tool_confirmation(True, confirm_id=confirm_id) is False
    assert _shown(handler) is None


def test_a_prompt_that_expired_in_line_for_the_model_takes_no_answer(handler):
    """The wait is over once the time is, even while the turn waits to go on."""
    back = threading.Event()

    class _Slot:
        def step_away(self):
            return True

        def come_back(self, _cancelled):
            return back.wait(5)

    handler.turn_slot = _Slot()
    one, confirm_id = _open(handler, SHELL, timeout=0.3)
    time.sleep(1.2)
    late = handler.resolve_tool_confirmation(True, confirm_id=confirm_id)
    back.set()
    assert late is False
    assert one.done() is False


def test_always_grants_the_prompt_it_names(handler):
    _open(handler, SHELL)
    _two, second_id = _open(handler, ("write_file", {"file_path": "notes.md"}))
    assert handler.resolve_tool_confirmation(True, always=True, confirm_id=second_id)
    assert handler.session_grants() == {"write_file:notes.md"}


def test_a_yes_without_an_id_is_taken_only_while_it_can_mean_one_prompt(handler):
    one, _ = _open(handler, SHELL)
    assert handler.resolve_tool_confirmation(True) is True
    assert one.done() is True
    _open(handler, SHELL)
    three, _ = _open(handler, IMAGE)
    assert handler.resolve_tool_confirmation(True) is False
    assert three.result == "waiting"
    assert handler.resolve_tool_confirmation(False) is True
    assert three.done() is False


@pytest.fixture
def client():
    permissions.reset_all()
    db = ChatDatabase(":memory:")
    app = FastAPI()
    app.include_router(chat_router)
    app.state.db = db
    app.state.session_locks = {}
    yield TestClient(app)
    helpers._active_sse_handlers.pop("two-cards", None)
    permissions.reset_all()
    db.close()


@pytest.mark.parametrize("always", [False, True], ids=["once", "always"])
@pytest.mark.parametrize("answer", [True, False], ids=["allow", "deny"])
def test_the_route_tells_a_tap_on_the_older_card_it_is_gone(
    client, handler, answer, always
):
    helpers._active_sse_handlers["two-cards"] = handler
    one, first_id = _open(handler, SHELL)
    two, second_id = _open(handler, SHELL)

    def tap(confirm_id):
        return client.post(
            "/api/chat/confirm-tool",
            json={
                "session_id": "two-cards",
                "confirm_id": confirm_id,
                "approved": answer,
                "always": always,
            },
        )

    late = tap(first_id)
    assert late.status_code == 409
    assert "no longer waiting" in late.json()["detail"]
    assert two.result == "waiting"
    assert permissions.for_session("two-cards").grants() == []
    assert tap(second_id).status_code == 200
    assert (one.done(), two.done()) == (False, answer)


# ── Questions ──────────────────────────────────────────────────────────────


def _question(handler, text):
    out = []
    thread = threading.Thread(
        target=lambda: out.append(handler.request_user_input_blocking(text)),
        daemon=True,
    )
    before = len([e for e in _events(handler) if e["type"] == "user_input_request"])
    thread.start()
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        asked = [e for e in _events(handler) if e["type"] == "user_input_request"]
        if len(asked) > before:
            break
        time.sleep(0.01)
    return thread, out, asked[-1]["request_id"]


def test_two_questions_each_get_their_own_answer(handler):
    one, first, first_id = _question(handler, "first?")
    two, second, second_id = _question(handler, "second?")
    assert handler.resolve_user_input(second_id, "B")
    two.join(5)
    assert (first, second) == ([], ["B"])
    assert handler.resolve_user_input(first_id, "A")
    one.join(5)
    assert first == ["A"]


def test_a_question_keeps_its_first_answer(handler):
    evt = threading.Event()
    handler._user_input_events["q"] = evt
    assert handler.resolve_user_input("q", "no") is True
    assert handler.resolve_user_input("q", "yes") is False
    assert handler._user_input_results["q"] == "no"


def test_a_stopped_question_takes_no_answer(handler):
    thread, out, request_id = _question(handler, "delete it?")
    handler.cancelled.set()
    assert handler.resolve_user_input(request_id, "yes") is False
    thread.join(5)
    assert out == ["__NO_RESPONSE__"]
