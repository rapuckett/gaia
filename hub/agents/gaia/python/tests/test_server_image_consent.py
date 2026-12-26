# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""``/query``'s ``image_consent`` (2.36) gates one turn's images, on its own thread."""

from __future__ import annotations

import asyncio
import contextlib
import contextvars
import json
import threading
import uuid
from unittest.mock import MagicMock

import pytest

pytest.importorskip("gaiapy")

from fastapi.testclient import TestClient  # noqa: E402
from gaia_reference import server as server_mod  # noqa: E402
from gaia_reference import session_registry as sr  # noqa: E402
from gaiapy import caller_auth  # noqa: E402

from gaia.llm.image_gate import (  # noqa: E402
    ImageGate,
    image_gate,
    image_left_unread,
    images_withheld_from,
    reading_document,
)

CLOUD = "fireworks.qwen3-vl"


class _Agent:
    def __init__(self, **_kwargs):
        self.console = None
        self.conversation_history = []
        self._cancel_event = None
        self._tools_registry = {}
        self.withheld: list = []
        self.documents: list = []
        self.model_id = "chat-model"
        self.settings_changed = False
        self.withheld_when_built = images_withheld_from(CLOUD)

    def built_settings_changed(self):
        return self.settings_changed

    def process_query(self, query, max_steps=None):
        self.withheld.append(images_withheld_from(CLOUD))
        # What indexing left in the background keeps: one document under way,
        # and a folder's next file.
        self.background = contextvars.copy_context()
        self.next_file = contextvars.copy_context()
        document = reading_document()
        self.background.run(document.__enter__)
        self.documents.append((self.background, document))
        return {"answer": "ok"}

    def close(self):
        pass


@pytest.fixture
def built(monkeypatch):
    caller_auth.reset()
    monkeypatch.delenv(caller_auth.TOKEN_FILE_ENV_VAR, raising=False)
    monkeypatch.delenv(caller_auth.TOKEN_ENV_VAR, raising=False)
    monkeypatch.setenv(caller_auth.ALLOW_NO_TOKEN_ENV_VAR, "1")
    agents: list = []

    def build(**kw):
        agents.append(_Agent(**kw))
        return agents[-1]

    monkeypatch.setattr(server_mod, "build_query_agent", build)
    monkeypatch.setattr(sr, "build_session_agent", build)
    sr.registry.clear()
    server_mod._registry = server_mod._RunRegistry()
    try:
        yield TestClient(
            server_mod.build_app(), base_url="http://127.0.0.1:8141"
        ), agents
    finally:
        for agent in agents:
            for context, document in agent.documents:
                context.run(document.__exit__, None, None, None)
        sr.registry.clear()
        server_mod._registry = server_mod._RunRegistry()
        caller_auth.reset()


def _query(client, **fields):
    body = {"query": "hi", "run_id": str(uuid.uuid4()), "context": [], **fields}
    return client.post("/v1/gaia/query", json=body)


def test_the_contract_advertises_image_consent():
    major, minor = (int(x) for x in server_mod.API_VERSION.split(".")[:2])
    assert (major, minor) >= (2, 36)
    assert "image_consent" in server_mod.QueryRequest.model_fields


def test_consent_gates_its_own_turn_only(built):
    """A phone's turn, then the PC's, in one chat."""
    client, agents = built
    asks = {"required": True, "allowed_model": None, "provider_name": "Fireworks AI"}
    for consent in (
        asks,
        None,
        {**asks, "allowed_model": CLOUD},
        {"required": False},
        asks,
    ):
        fields = {"session_id": "chat-1"}
        if consent is not None:
            fields["image_consent"] = consent
        assert _query(client, **fields).status_code == 200
    assert len(agents) == 1
    assert agents[0].withheld == ["Fireworks AI", None, None, None, "Fireworks AI"]


@pytest.mark.parametrize(
    "consent",
    [None, {}, {"required": "yes"}, {"required": 1}, {"required": True, "x": 1}, 1],
)
def test_a_malformed_consent_is_refused(built, consent):
    client, agents = built
    assert _query(client, image_consent=consent).status_code == 422
    assert agents == []


def _asks(allowed=None):
    return {"required": True, "allowed_model": allowed, "provider_name": "Fireworks AI"}


@pytest.mark.parametrize(
    "consent, withheld",
    [(_asks(), "Fireworks AI"), (_asks(CLOUD), None), (None, None)],
)
@pytest.mark.parametrize("session", [{}, {"session_id": "chat-1"}])
def test_the_gate_is_open_while_the_agent_is_built(built, session, consent, withheld):
    """Building an agent indexes the chat's saved documents again."""
    client, agents = built
    fields = {**session, **({"image_consent": consent} if consent else {})}
    assert _query(client, **fields).status_code == 200
    assert agents[0].withheld_when_built == withheld
    assert agents[0].withheld == [withheld]


def test_the_gate_is_open_while_changed_settings_rebuild_the_agent(built):
    client, agents = built
    assert _query(client, session_id="chat-1").status_code == 200
    agents[0].settings_changed = True
    response = _query(client, session_id="chat-1", image_consent=_asks())
    assert response.status_code == 200
    assert [a.withheld_when_built for a in agents] == [None, "Fireworks AI"]


@pytest.mark.parametrize("consent, sent", [(_asks(), False), (_asks(CLOUD), True)])
def test_a_real_agent_reads_its_saved_documents_under_the_gate(
    built, monkeypatch, tmp_path, consent, sent
):
    from gaia_reference import chat_agent
    from gaia_reference.session import SessionManager

    scan = tmp_path / "scan.pdf"
    scan.write_bytes(b"%PDF-1.4")
    indexed = []

    def _index(path, *_a, **_k):
        indexed.append((path, images_withheld_from(CLOUD)))
        return {"success": True, "evicted": []}

    rag = MagicMock(indexed_files=set())
    rag.is_full.return_value = False
    rag.index_document.side_effect = _index
    monkeypatch.setattr(
        chat_agent.ChatAgent, "rag", property(lambda _s: rag, lambda _s, _v: None)
    )
    saved = MagicMock(indexed_documents=[str(scan)], chat_history=[])
    monkeypatch.setattr(SessionManager, "load_session", lambda _s, _id: saved)

    def _build(**_kwargs):
        chat_agent.ChatAgent(
            chat_agent.ChatAgentConfig(
                ui_session_id="chat-1", allowed_paths=[str(tmp_path)], silent_mode=True
            )
        )
        agents.append(_Agent())
        return agents[-1]

    client, agents = built
    monkeypatch.setattr(sr, "build_session_agent", _build)
    response = _query(client, session_id="chat-1", image_consent=consent)
    assert response.status_code == 200
    assert indexed == [(str(scan.resolve()), None if sent else "Fireworks AI")]


# ── Indexing that outlives the reply ───────────────────────────────────────


def _withheld_in_the_background(agent):
    return agent.background.run(images_withheld_from, CLOUD)


def test_after_the_reply_a_yes_covers_only_the_document_under_way(built):
    client, agents = built
    _query(client, session_id="chat-1", image_consent=_asks(CLOUD))
    assert agents[0].withheld == [None]
    assert _withheld_in_the_background(agents[0]) is None
    assert agents[0].next_file.run(images_withheld_from, CLOUD) == "Fireworks AI"
    assert agents[0].next_file.run(_read_a_document) == "Fireworks AI"


def _read_a_document():
    with reading_document():
        return images_withheld_from(CLOUD)


def test_a_yes_lasts_past_the_reply_until_the_session_ends(built):
    client, agents = built
    _query(client, session_id="chat-1", image_consent=_asks(CLOUD))
    assert _withheld_in_the_background(agents[0]) is None
    assert client.delete("/v1/gaia/sessions/chat-1").status_code == 200
    assert _withheld_in_the_background(agents[0]) == "Fireworks AI"


def test_a_yes_ends_when_the_chat_changes_model(built):
    client, agents = built
    _query(client, session_id="chat-1", image_consent=_asks(CLOUD))
    agents[0].model_id = "another-model"
    assert _withheld_in_the_background(agents[0]) == "Fireworks AI"


@pytest.mark.parametrize("during_setup", [True, False])
def test_stop_ends_a_yes(built, monkeypatch, during_setup):
    client, agents = built
    run_id = str(uuid.uuid4())
    seen = []

    def _stop(*_a, **_k):
        assert client.post(f"/v1/gaia/query/{run_id}/cancel").status_code == 200
        seen.append(images_withheld_from(CLOUD))
        return {"answer": "stopped"}

    if during_setup:

        def _build(**kw):
            _stop()
            agents.append(_Agent(**kw))
            return agents[-1]

        monkeypatch.setattr(sr, "build_session_agent", _build)
    else:
        monkeypatch.setattr(_Agent, "process_query", _stop)
    _query(client, session_id="chat-1", run_id=run_id, image_consent=_asks(CLOUD))
    assert seen == ["Fireworks AI"]


@pytest.mark.parametrize("consent", [None, _asks()])
def test_stopping_a_later_reply_ends_an_earlier_yes_too(built, monkeypatch, consent):
    client, agents = built
    _query(client, session_id="chat-1", image_consent=_asks(CLOUD))
    assert _withheld_in_the_background(agents[0]) is None
    run_id = str(uuid.uuid4())

    def _stop(*_a, **_k):
        assert client.post(f"/v1/gaia/query/{run_id}/cancel").status_code == 200
        return {"answer": "stopped"}

    monkeypatch.setattr(_Agent, "process_query", _stop)
    fields = {"image_consent": consent} if consent else {}
    _query(client, session_id="chat-1", run_id=run_id, **fields)
    assert _withheld_in_the_background(agents[0]) == "Fireworks AI"


def test_a_reply_that_ends_in_an_error_leaves_only_the_document_under_way(
    built, monkeypatch
):
    client, agents = built
    answer = _Agent.process_query

    def _fail(self, *args, **kwargs):
        answer(self, *args, **kwargs)
        raise RuntimeError("the model broke")

    monkeypatch.setattr(_Agent, "process_query", _fail)
    _query(client, session_id="chat-1", image_consent=_asks(CLOUD))
    assert _withheld_in_the_background(agents[0]) is None
    assert agents[0].next_file.run(_read_a_document) == "Fireworks AI"


def test_the_phone_hanging_up_mid_reply_ends_the_yes(built, monkeypatch):
    _, agents = built
    answer = _Agent.process_query
    answering, let_go = threading.Event(), threading.Event()

    def _slow(self, *args, **kwargs):
        result = answer(self, *args, **kwargs)
        answering.set()
        let_go.wait(30)
        return result

    monkeypatch.setattr(_Agent, "process_query", _slow)

    async def _hang_up():
        response = await server_mod.query(
            server_mod.QueryRequest(
                query="hi",
                run_id=str(uuid.uuid4()),
                context=[],
                session_id="chat-1",
                image_consent=_asks(CLOUD),
            )
        )
        stream = response.body_iterator
        waiting = asyncio.ensure_future(stream.__anext__())
        assert await asyncio.to_thread(answering.wait, 30)
        assert _withheld_in_the_background(agents[0]) is None
        waiting.cancel()
        with contextlib.suppress(asyncio.CancelledError, StopAsyncIteration):
            await waiting
        await stream.aclose()

    try:
        asyncio.run(_hang_up())
        # The run itself is still going.
        assert _withheld_in_the_background(agents[0]) == "Fireworks AI"
        assert agents[0].next_file.run(_read_a_document) == "Fireworks AI"
    finally:
        let_go.set()


# ── Turns nobody can be asked during ───────────────────────────────────────


def _reported(response):
    events = [
        json.loads(line[len("data: ") :])
        for line in response.text.splitlines()
        if line.startswith("data: {")
    ]
    kinds = [e["type"] for e in events]
    reports = [i for i, e in enumerate(events) if "images_unread" in e]
    assert all(i < kinds.index("final") for i in reports)
    return [one for i in reports for one in events[i]["images_unread"]]


def test_the_contract_advertises_unattended():
    major, minor = (int(x) for x in server_mod.API_VERSION.split(".")[:2])
    assert (major, minor) >= (2, 38)
    assert "unattended" in server_mod.QueryRequest.model_fields


@pytest.mark.parametrize(
    "consent, withheld", [(None, "Fireworks AI"), (_asks(CLOUD), None)]
)
def test_an_unattended_turn_sends_images_only_to_the_allowed_model(
    built, consent, withheld
):
    client, agents = built
    fields = {"image_consent": consent} if consent else {}
    assert _query(client, unattended=True, **fields).status_code == 200
    [agent] = agents
    assert agent.withheld == [withheld] and agent.withheld_when_built == withheld


@pytest.mark.parametrize("unattended", [None, "yes", 1])
def test_a_malformed_unattended_is_refused(built, unattended):
    client, agents = built
    assert _query(client, unattended=unattended).status_code == 422
    assert agents == []


def test_a_files_own_rule_holds_beside_an_unattended_turns(built, monkeypatch):
    client, _agents = built
    seen = []

    def _read(self, *_args, **_kwargs):
        with image_gate(ImageGate(standing=lambda _model: False)):
            with reading_document("/docs/mine.pdf"):
                seen.append(images_withheld_from(CLOUD))
                image_left_unread()
        seen.append(images_withheld_from(CLOUD))
        return {"answer": "ok"}

    monkeypatch.setattr(_Agent, "process_query", _read)
    sent = _query(client, unattended=True, image_consent=_asks(CLOUD))
    assert seen == ["Fireworks AI", None]
    assert _reported(sent) == [
        {"kind": "file_rule", "file": "/docs/mine.pdf", "provider": "Fireworks AI"}
    ]


def test_an_unattended_turn_names_what_it_left_out(built, monkeypatch):
    client, _agents = built

    def _read(self, *_args, **_kwargs):
        with reading_document("/docs/r.pdf"):
            images_withheld_from(CLOUD)
            image_left_unread()
        return {"answer": "ok"}

    monkeypatch.setattr(_Agent, "process_query", _read)
    assert _reported(_query(client, unattended=True)) == [
        {"kind": "not_picked", "file": "/docs/r.pdf", "provider": "Fireworks AI"}
    ]
    assert _reported(_query(client, image_consent=_asks())) == []


def test_a_document_under_way_that_lost_nothing_is_not_reported(built):
    client, _agents = built
    answer = _query(client, unattended=True)
    assert _reported(answer) == []


def test_images_held_back_in_the_background_are_reported_in_general(built, monkeypatch):
    client, _agents = built
    answer = _Agent.process_query

    def _leave(self, *args, **kwargs):
        result = answer(self, *args, **kwargs)
        self.background.run(images_withheld_from, CLOUD)
        return result

    monkeypatch.setattr(_Agent, "process_query", _leave)
    assert _reported(_query(client, unattended=True)) == [
        {"kind": "maybe", "file": None, "provider": None}
    ]
