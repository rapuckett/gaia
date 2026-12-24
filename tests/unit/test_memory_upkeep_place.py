# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Memory upkeep reads older chats only into a model on this PC, call by call.

Each run uses the real ``AgentSDK`` over a client that records which model every
request names, and switches the chat's model partway.
"""

from collections import Counter
from types import SimpleNamespace
from unittest.mock import MagicMock

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from gaia.agents.base import procedural_memory
from gaia.agents.base.memory import MemoryMixin, MemoryUpkeepHeld, _embedding_to_blob
from gaia.agents.base.memory_store import MemoryStore
from gaia.chat.sdk import AgentConfig, AgentSDK
from gaia.llm import lemonade_client as lc
from gaia.llm.inference_location import resolve_inference_location
from gaia.ui.routers import memory as memory_router

LOCAL = lc.DEFAULT_MODEL_NAME
CLOUD = "fireworks.some-model"
UNPLACED = "opencode.big-model"
THIS_PC_ONLY = (
    "Memory cleanup reads your older chats, so it only runs on a model on this PC. "
    "Switch to one, send a message, then try again."
)
SUMMARY = '{"summary": "They talked about the garden.", "knowledge": []}'
VERDICT = '{"relationship": "reinforce", "action": "noop"}'


class _Client:
    """Counts requests by the model they name; switches after *switch_after*."""

    def __init__(self, reply, switch_after=None, to=CLOUD):
        self.calls = Counter()
        self.reply, self.switch_after, self.to = reply, switch_after, to
        self.sdk = None

    def chat(self, messages, model=None, stream=False, **_kwargs):
        self.calls[model] += 1
        if sum(self.calls.values()) == self.switch_after:
            self.sdk.config.model = self.to
        return self.reply

    def __getattr__(self, _name):
        return lambda *_a, **_k: None


class _Host(MemoryMixin):
    def _inference_location(self):
        return resolve_inference_location(self.chat.effective_model)


@pytest.fixture(autouse=True)
def no_model_list(monkeypatch):
    monkeypatch.setattr(lc, "_CLOUD_MODELS", {})

    def stopped(*_a, **_k):
        raise lc.LemonadeClientError("not reachable")

    monkeypatch.setattr(lc.LemonadeClient, "list_models", stopped)


@pytest.fixture
def store(tmp_path):
    opened = MemoryStore(tmp_path / "memory.db")
    yield opened
    opened.close()


@pytest.fixture
def make_host(store):
    def make(reply, model=LOCAL, **switch):
        client = _Client(reply, **switch)
        host = _Host()
        host.chat = client.sdk = AgentSDK(AgentConfig(model=model), llm_client=client)
        host._memory_store = store
        host._memory_context = "global"
        host._memory_post_init_pending = False
        host._vector_index = MagicMock(ntotal=9)
        host._embedding_dim = 8
        host._vector_remove = MagicMock()
        host._embed_and_index = MagicMock()
        host._refresh_stable_memory_prompt = MagicMock()
        return host, client

    return make


def _old_chats(store, count=3):
    for n in range(count):
        for turn in range(6):
            role = "assistant" if turn % 2 else "user"
            store.store_turn(f"chat-{n}", role, f"garden plan {n} line {turn}")
    with store._lock:
        store._conn.execute(
            "UPDATE conversations SET timestamp = datetime('now', '-20 days')"
        )
        store._conn.commit()


def _pairs(store, count=3):
    for n in range(count):
        axis = np.zeros(8, dtype=np.float32)
        axis[n] = 1.0
        for side in ("tea", "coffee"):
            kid = store.store(category="fact", content=f"{side} habit number {n} here")
            store.store_embedding(kid, _embedding_to_blob(axis))


def _unread(store):
    return len(
        store.get_unconsolidated_sessions(older_than_days=14, min_turns=5, limit=9)
    )


def _notes(store):
    return store._conn.execute(
        "SELECT COUNT(*) FROM knowledge WHERE source = 'consolidation'"
    ).fetchone()[0]


def _reconciled(store):
    return store._conn.execute(
        "SELECT COUNT(*) FROM knowledge WHERE metadata LIKE '%reconciled_with%'"
    ).fetchone()[0]


@pytest.mark.parametrize("to", [CLOUD, UNPLACED])
def test_consolidation_stops_at_the_switch_and_keeps_what_is_done(store, make_host, to):
    _old_chats(store)
    host, client = make_host(SUMMARY, switch_after=1, to=to)
    with pytest.raises(MemoryUpkeepHeld):
        host.consolidate_old_sessions()
    assert client.calls == {LOCAL: 1}
    assert _unread(store) == 2
    assert _notes(store) == 1


@pytest.mark.parametrize("to", [CLOUD, UNPLACED])
def test_reconciliation_stops_at_the_switch_and_keeps_what_is_done(
    store, make_host, to
):
    _pairs(store)
    host, client = make_host(VERDICT, switch_after=1, to=to)
    with pytest.raises(MemoryUpkeepHeld):
        host.reconcile_memory()
    assert client.calls == {LOCAL: 1}
    assert _reconciled(store) == 2


def test_automatic_upkeep_waits_quietly_and_finishes_later(store, make_host, caplog):
    _old_chats(store)
    host, client = make_host(SUMMARY, switch_after=1)
    host.start_skill_synthesis = MagicMock()

    host._run_memory_post_init()

    assert client.calls == {LOCAL: 1}
    assert host._memory_post_init_pending is True
    host.start_skill_synthesis.assert_not_called()
    assert [r for r in caplog.records if r.levelname in ("WARNING", "ERROR")] == []

    assert host._memory_upkeep_held() is True
    host.chat.config.model = LOCAL
    assert host._memory_upkeep_held() is False
    host._run_memory_post_init()
    assert client.calls == {LOCAL: 3}
    assert _unread(store) == 0


@pytest.mark.parametrize("model", [CLOUD, UNPLACED])
def test_automatic_upkeep_waits_for_a_confirmed_model(make_host, model):
    host, _client = make_host(SUMMARY, model=model)
    assert host._memory_upkeep_held() is True


def test_a_switch_while_the_model_list_is_read_is_caught(make_host, monkeypatch):
    host, _client = make_host(SUMMARY, model="My-GGUF")

    def read(*_a, **_k):
        host.chat.config.model = CLOUD
        return {"data": [{"id": "My-GGUF", "recipe": "llamacpp"}]}

    monkeypatch.setattr(lc.LemonadeClient, "list_models", read)
    with pytest.raises(MemoryUpkeepHeld):
        host._confirm_upkeep_model()


def test_learning_procedures_stops_at_the_switch(make_host, monkeypatch):
    host, client = make_host("SKIP", switch_after=1)
    clusters = [SimpleNamespace(occurrences=2, goal=f"goal {n}") for n in range(2)]
    host._memory_store = MagicMock()
    host._memory_store.erased_since.return_value = False
    window = [{"session_id": "a"}]
    monkeypatch.setattr(
        procedural_memory, "extract_sequences", lambda *_a, **_k: window
    )
    monkeypatch.setattr(
        procedural_memory, "cluster_by_goal", lambda *_a, **_k: clusters
    )
    monkeypatch.setattr(
        procedural_memory,
        "distill_cluster",
        lambda cluster, send: send(messages=[{"role": "user", "content": "x"}])
        and None,
    )
    host._drop_consumed_episodes = lambda *_a: (window, set())
    host._mark_unclusterable_episodes = lambda *_a: (window, set())
    host._mark_declined_episodes = lambda *_a: (window, set())
    host._mark_rejected_goals = lambda *_a: set()
    host._mark_cluster_consumed = MagicMock(return_value={"a"})
    host._advance_synthesis_watermark = MagicMock()

    host._synthesize_skills()

    assert client.calls == {LOCAL: 1}
    assert host._mark_cluster_consumed.call_count == 1
    assert host._memory_post_init_pending is True


@pytest.mark.parametrize(
    "job,seed,reply",
    [("consolidate", _old_chats, SUMMARY), ("reconcile", _pairs, VERDICT)],
)
def test_a_run_by_hand_reports_the_switch(
    store, make_host, monkeypatch, job, seed, reply
):
    seed(store)
    host, client = make_host(reply, switch_after=1)
    monkeypatch.setattr(memory_router, "_confirm_upkeep_fn", host._confirm_upkeep_model)
    monkeypatch.setattr(memory_router, "_consolidate_fn", host.consolidate_old_sessions)
    monkeypatch.setattr(memory_router, "_reconcile_fn", host.reconcile_memory)
    app = FastAPI()
    app.include_router(memory_router.router)
    with TestClient(app, headers={"X-Gaia-UI": "1"}) as web:
        answer = web.post(f"/api/memory/{job}")
    assert (answer.status_code, answer.json()["detail"]) == (409, THIS_PC_ONLY)
    assert client.calls == {LOCAL: 1}
