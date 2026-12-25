# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""``/query``'s ``image_consent`` (2.36) gates one turn's images, on its own thread."""

from __future__ import annotations

import uuid

import pytest

pytest.importorskip("gaiapy")

from fastapi.testclient import TestClient  # noqa: E402
from gaiapy import caller_auth  # noqa: E402
from gaiapy import server as server_mod  # noqa: E402
from gaiapy import session_registry as sr  # noqa: E402

from gaia.llm.image_gate import images_withheld_from  # noqa: E402

CLOUD = "fireworks.qwen3-vl"


class _Agent:
    def __init__(self, **_kwargs):
        self.console = None
        self.conversation_history = []
        self._cancel_event = None
        self._tools_registry = {}
        self.withheld: list = []

    def process_query(self, query, max_steps=None):
        self.withheld.append(images_withheld_from(CLOUD))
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
