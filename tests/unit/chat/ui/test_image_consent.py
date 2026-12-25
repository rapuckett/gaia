# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""A turn started away from the PC asks before an image goes to a cloud model.

The person on the phone may never have been asked about the model that reads an
image GAIA opens itself, such as a screenshot. The agent asks; this covers what
it is told, who counts as away, and that no setting answers for the person.
"""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

import gaia.llm.lemonade_client as lemonade_client
import gaia.ui._chat_helpers as helpers
import gaia.ui.routers.providers as providers
from gaia.config import GaiaConfig
from gaia.llm.inference_location import InferenceLocation
from gaia.llm.lemonade_client import DEFAULT_MODEL_NAME, LemonadeClientError
from gaia.ui import permissions as session_permissions
from gaia.ui import saved_grants
from gaia.ui.auto_mode import ALWAYS_ASKED_TOOLS, Verdict
from gaia.ui.database import ChatDatabase
from gaia.ui.image_consent import consent_key, is_agreed
from gaia.ui.models import ChatRequest
from gaia.ui.server import create_app
from gaia.ui.sidecar import daemon_client, relay
from gaia.ui.sidecar.profiles import GAIA_PROFILE
from gaia.ui.sse_handler import SSEOutputHandler

from .device_scope import ALLOWED, PC, on_listener

CLOUD_READER = "fireworks.qwen3-vl"
OTHER_CLOUD = "amd.gemma-vision"
UNPLACED = "some-router"

ASKS = {"vision_model": True, "image_consent": True}
OLDER = {"vision_model": True}
OLDEST: dict = {}


class _Lemonade:
    """A model server that lists only the local default."""

    unreadable = False

    def __init__(self, *_a, **_k):
        self.base_url = "http://127.0.0.1:13305/api/v1"

    def list_models(self, show_all=False):
        if self.unreadable:
            raise LemonadeClientError("connection refused")
        return {"data": [{"id": DEFAULT_MODEL_NAME, "downloaded": True}]}

    def health_check(self):
        return {"all_models_loaded": []}


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    monkeypatch.setattr(lemonade_client, "LemonadeClient", _Lemonade)
    session_permissions.reset_all()
    yield
    session_permissions.reset_all()


class _Proxy:
    agent_id = "gaia"

    def __init__(self, capabilities=None):
        self.bodies: list = []
        self.decisions: list = []
        self._capabilities = capabilities or {}

    def init(self):
        return 200, {}

    def capabilities(self):
        return self._capabilities

    def query_stream(self, body, read_timeout, on_response):
        self.bodies.append(body)
        yield {"type": "final", "answer": "ok"}

    def cancel_query(self, _rid):
        pass

    def set_bypass(self, _session_id, _on):
        pass

    def tool_decision(self, run_id, decision, confirm_id):
        self.decisions.append((run_id, decision, confirm_id))
        return {}


def _configure(**config):
    GaiaConfig.config_path().write_text(
        json.dumps(
            {
                "default_model": DEFAULT_MODEL_NAME,
                "last_model": DEFAULT_MODEL_NAME,
                "flagship_agent": "gaiacpp",
                **config,
            }
        ),
        encoding="utf-8",
    )


def _drain(handler):
    events = []
    while not handler.event_queue.empty():
        events.append(handler.event_queue.get_nowait())
    return events


def _turn(monkeypatch, capabilities, *, model=None, images_allowed=None, **kwargs):
    proxy = _Proxy(capabilities)
    handle = SimpleNamespace(api_version="2.27", proxy=lambda: proxy)
    monkeypatch.setattr(daemon_client, "acquire_handle", lambda _id: handle)
    monkeypatch.setattr(helpers, "_replay_cloud_key_for_relay", lambda *_a: True)
    handler = SSEOutputHandler()
    helpers._dispatch_sidecar_query(
        handler,
        ChatRequest(
            session_id="s",
            message="What is on my screen?",
            agent_type="gaia",
            images_allowed=images_allowed,
        ),
        [],
        model,
        "gaia",
        **kwargs,
    )
    return proxy.bodies, [e for e in _drain(handler) if e["type"] == "agent_error"]


# ── What the agent is told ─────────────────────────────────────────────────


def test_a_cloud_reader_nobody_agreed_to_is_sent_with_its_name(monkeypatch):
    _configure(vision_model=CLOUD_READER)
    [body], errors = _turn(monkeypatch, ASKS, away=True)
    assert body["vision_model"] == CLOUD_READER
    assert body["image_consent"] == {
        "required": True,
        "allowed_model": None,
        "provider_name": "Fireworks AI",
    }
    assert errors == []


def test_a_yes_to_that_provider_covers_the_one_model(monkeypatch):
    _configure(vision_model=CLOUD_READER)
    [body], _ = _turn(monkeypatch, ASKS, away=True, images_allowed=["fireworks"])
    assert body["image_consent"]["allowed_model"] == CLOUD_READER


@pytest.mark.parametrize(
    "allowed", [[], ["fireworks"], ["AMD"], ["amd@this_pc"], [OTHER_CLOUD]]
)
def test_a_yes_to_anything_else_does_not_count(monkeypatch, allowed):
    _configure(vision_model=OTHER_CLOUD)
    [body], _ = _turn(monkeypatch, ASKS, away=True, images_allowed=allowed)
    assert body["image_consent"]["allowed_model"] is None
    assert body["image_consent"]["provider_name"] == "the AMD LLM Gateway"


def test_a_reader_nobody_can_place_has_no_name_and_no_yes(monkeypatch):
    _configure(vision_model=UNPLACED)
    [body], _ = _turn(
        monkeypatch, ASKS, away=True, images_allowed=["fireworks", UNPLACED, "unknown"]
    )
    assert body["image_consent"] == {
        "required": True,
        "allowed_model": None,
        "provider_name": None,
    }


def test_a_local_reader_is_named_to_nobody(monkeypatch):
    _configure()
    [body], errors = _turn(monkeypatch, ASKS, away=True)
    assert body["vision_model"] == DEFAULT_MODEL_NAME
    assert body["image_consent"]["provider_name"] is None
    assert errors == []


@pytest.mark.parametrize("reader", [CLOUD_READER, UNPLACED, None])
@pytest.mark.parametrize("capabilities", [ASKS, OLDER, OLDEST])
def test_a_turn_from_the_pc_is_sent_as_before(monkeypatch, reader, capabilities):
    """Whatever the request says about images, and however old the agent."""
    _configure(**({"vision_model": reader} if reader else {}))
    [plain], _ = _turn(monkeypatch, capabilities)
    [claims], errors = _turn(monkeypatch, capabilities, images_allowed=["fireworks"])
    assert errors == []
    for body in (plain, claims):
        assert "image_consent" not in body and "vision_unavailable" not in body
        assert body.get("vision_model") == (
            (reader or DEFAULT_MODEL_NAME) if capabilities.get("vision_model") else None
        )
        body.pop("run_id")
    assert plain == claims


# ── An agent too old to ask ────────────────────────────────────────────────


@pytest.mark.parametrize(
    "reader, who", [(CLOUD_READER, "Fireworks AI"), (UNPLACED, "cannot place")]
)
def test_an_older_agent_reads_no_images_and_says_what_to_update(
    monkeypatch, reader, who
):
    _configure(vision_model=reader)
    [body], errors = _turn(monkeypatch, OLDER, away=True)
    assert errors == [], "a typed question must still be answered"
    assert "vision_model" not in body and "image_consent" not in body
    assert who in body["vision_unavailable"]
    assert "Update GAIA" in body["vision_unavailable"]


def test_an_older_agent_still_reads_what_is_local_or_agreed_to(monkeypatch):
    _configure()
    [body], _ = _turn(monkeypatch, OLDER, away=True)
    assert body["vision_model"] == DEFAULT_MODEL_NAME
    _configure(vision_model=CLOUD_READER)
    [body], _ = _turn(monkeypatch, OLDER, away=True, images_allowed=["fireworks"])
    assert body["vision_model"] == CLOUD_READER
    assert "vision_unavailable" not in body and "image_consent" not in body


def test_the_oldest_agent_reads_with_its_chat_model_so_only_that_one_counts(
    monkeypatch,
):
    _configure(vision_model=CLOUD_READER)
    bodies, errors = _turn(monkeypatch, OLDEST, away=True, model=DEFAULT_MODEL_NAME)
    assert len(bodies) == 1 and errors == []
    bodies, [error] = _turn(monkeypatch, OLDEST, away=True, model=OTHER_CLOUD)
    assert bodies == []
    assert "Update GAIA" in error["content"]
    bodies, errors = _turn(
        monkeypatch, OLDEST, away=True, model=OTHER_CLOUD, images_allowed=["amd"]
    )
    assert len(bodies) == 1 and errors == []


# ── Which yes matches which reader ─────────────────────────────────────────


@pytest.mark.parametrize(
    "provider, network, key",
    [
        ("fireworks", None, "fireworks"),
        ("amd", None, "amd"),
        ("claude", None, "claude"),
        ("venice", "internet", "venice"),
        ("venice", "this_pc", "venice@this_pc"),
        ("venice", "local_network", "venice@local_network"),
        ("venice", None, "venice@unplaced"),
    ],
)
def test_the_key_is_the_one_the_phone_keeps(monkeypatch, provider, network, key):
    monkeypatch.setattr(providers, "provider_network", lambda _p: network)
    place = InferenceLocation(provider, f"{provider}.m", remote=True)
    assert consent_key(place) == key
    assert is_agreed(place, [key])
    assert not is_agreed(place, None)
    others = {"venice", "venice@this_pc", "venice@local_network", "venice@unplaced"}
    assert not is_agreed(place, others - {key})


@pytest.mark.parametrize(
    "place",
    [
        None,
        InferenceLocation("lemonade", "m", remote=False),
        InferenceLocation("", "hybrid", remote=True),
    ],
)
def test_a_place_with_no_provider_has_no_key(place):
    assert consent_key(place) is None
    assert not is_agreed(place, ["", "None", "lemonade", "unknown"])


# ── Who counts as away ─────────────────────────────────────────────────────


@pytest.mark.parametrize("claim", [{}, {"away": False}, {"away": True}])
@pytest.mark.parametrize(
    "from_phone, headers, expected",
    [
        (False, {}, False),
        (True, {}, True),
        (False, {"X-Forwarded-For": "203.0.113.9"}, True),
    ],
)
def test_the_listener_decides_who_is_away_not_the_request(
    claim, from_phone, headers, expected
):
    app = create_app(db_path=":memory:")
    pc = TestClient(app, client=PC)
    sid = pc.post("/api/sessions", json={}).json()["id"]
    seen = []

    async def _impl(_run, _db, _session, _request, away):
        seen.append(away)
        yield 'data: {"type": "done"}\n\n'

    sender = pc
    if from_phone:
        phone = on_listener(app, ALLOWED)
        phone.state = app.state
        sender = TestClient(phone, client=PC)
    with patch.object(helpers, "_stream_chat_impl", _impl):
        response = sender.post(
            "/api/chat/send",
            json={"session_id": sid, "message": "hi", **claim},
            headers=headers,
        )
    if headers and response.status_code in (401, 403):
        pytest.skip("this caller can't send at all")
    assert response.status_code == 200, response.text
    assert seen == [expected]


@pytest.mark.parametrize("away", [True, False])
def test_the_origin_reaches_the_relayed_turn(monkeypatch, away):
    seen = {}

    def _dispatch(sse_handler, request, _pairs, _model, _agent, **kwargs):
        seen.update(kwargs, images_allowed=request.images_allowed)
        sse_handler._emit({"type": "answer", "content": "ok"})

    entry = SimpleNamespace(is_sidecar=True, id="gaia", name="GAIA")
    registry = SimpleNamespace(get=lambda _id: entry, resolve_model=lambda _id: None)

    async def _no_title(**_kwargs):
        return None

    monkeypatch.setattr(helpers, "_agent_registry", registry)
    monkeypatch.setattr(helpers, "_dispatch_sidecar_query", _dispatch)
    monkeypatch.setattr(helpers, "_maybe_update_session_title", _no_title)
    monkeypatch.setattr(helpers, "_load_for_sidecar_turn", lambda *_a: None)
    db = ChatDatabase(":memory:")
    session = db.create_session(agent_type="gaia")
    request = ChatRequest(
        session_id=session["id"],
        message="hi",
        agent_type="gaia",
        images_allowed=["fireworks"],
    )

    async def _drive():
        async for _ in helpers._stream_chat_impl(
            SimpleNamespace(handler=None), db, session, request, away
        ):
            pass

    asyncio.run(_drive())
    assert seen["away"] is away
    assert seen["images_allowed"] == ["fireworks"]


# ── Nothing answers it for the person ──────────────────────────────────────

_CARD = {
    "type": "needs_confirmation",
    "action": "send_image_to_cloud",
    "summary": "Send this image to Fireworks AI?",
    "confirm_id": "c-1",
    "args": {"path": "/shots/a.png", "question": "What is it?"},
    "prompt_context": {"risk_note": "Fireworks AI gets this image."},
}


def _asked(handler, **changes):
    proxy = _Proxy()
    handler.active_relay_proxy = proxy
    handler.active_relay_run_id = "r-1"
    relay._dispatch_one(handler, {**_CARD, **changes}, GAIA_PROFILE, True, True, "s")
    assert proxy.decisions == [], "answered without the person"
    [card] = [e for e in _drain(handler) if e["type"] == "permission_request"]
    # Cleared, so its timer doesn't outlive the test.
    scope = handler.relay_always_scope("c-1")
    handler.set_relay_confirmation(None)
    return card, scope


def test_the_card_keeps_the_question_and_the_note():
    card, scope = _asked(SSEOutputHandler())
    assert card["tool"] == "send_image_to_cloud"
    assert card["summary"] == "Send this image to Fireworks AI?"
    assert card["needs_person"] is True
    assert "Fireworks AI gets this image." in card["args"].values()
    assert scope is None


def test_auto_does_not_answer_it_even_if_the_agent_forgets_to_say_so():
    class _Reviewer:
        calls = 0

        def __getattr__(self, _name):
            def review(*_a, **_k):
                self.calls += 1
                return Verdict(True)

            return review

    handler = SSEOutputHandler()
    handler.auto_mode = True
    handler.auto_reviewer = _Reviewer()
    card, _ = _asked(handler)
    assert card["needs_person"] is True
    assert handler.auto_reviewer.calls == 0
    assert "send_image_to_cloud" in ALWAYS_ASKED_TOOLS


def test_a_saved_approval_does_not_answer_it_and_always_is_not_offered():
    scope = "send_image_to_cloud: /shots"
    saved_grants.save("send_image_to_cloud", scope, "sending images")
    card, offered = _asked(
        SSEOutputHandler(),
        always_scope=scope,
        always_label="sending images",
        prompt_context={},
    )
    assert "always_scope" not in card and "always_label" not in card
    assert offered is None


def test_full_access_does_not_answer_it():
    session_permissions.seed_new_session("s", session_permissions.MODE_FULL_ACCESS)
    _asked(SSEOutputHandler())
