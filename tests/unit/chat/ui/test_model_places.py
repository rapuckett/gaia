# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Where GAIA says a model runs, from a start where nothing has been read yet."""

import json
import socket
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from gaia.agents.base.memory import MemoryMixin
from gaia.config import GaiaConfig
from gaia.llm import cloud_providers
from gaia.llm import lemonade_client as lc
from gaia.llm import listed_models
from gaia.llm.inference_location import InferenceLocation
from gaia.ui import _chat_helpers as chat
from gaia.ui.database import ChatDatabase
from gaia.ui.dependencies import get_db
from gaia.ui.routers import memory, providers
from gaia.ui.server import create_app

CLOUD = {"id": "opencode.big-model", "recipe": "cloud", "cloud_provider": "opencode"}
LOCAL = {"id": "Qwen3.5-9B-GGUF", "recipe": "llamacpp"}
GEMMA = lc.DEFAULT_MODEL_NAME
QWEN = lc.LARGE_DEFAULT_MODEL_NAME
THIS_PC_ONLY = (
    "Memory cleanup reads your older chats, so it only runs on a model on this PC. "
    "Switch to one, send a message, then try again."
)


@pytest.fixture(autouse=True)
def cold(monkeypatch):
    """No list read, and Lemonade stopped: any request fails the way it would."""
    monkeypatch.delenv("GAIA_EVAL_AGENT_PROVIDER", raising=False)
    monkeypatch.setattr(lc, "_CLOUD_MODELS", {})
    monkeypatch.setattr(lc, "_CLOUD_PROVIDERS", frozenset())

    def stopped(*_a, **_k):
        raise providers.ProviderError("not reachable", status=503)

    monkeypatch.setattr(providers, "_lemonade", stopped)

    def no_list(*_a, **_k):
        raise lc.LemonadeClientError("not reachable")

    monkeypatch.setattr(lc.LemonadeClient, "list_models", no_list)
    monkeypatch.setattr(
        cloud_providers,
        "_fetch_vision_models",
        lambda _e: pytest.fail("asked a provider only to say where images go"),
    )


def restart(monkeypatch):
    """Drop what the process holds; what is on disk stays."""
    monkeypatch.setattr(lc, "_CLOUD_MODELS", {})
    monkeypatch.setattr(listed_models, "_listed", {})
    monkeypatch.setattr(listed_models, "_saved", {"key": None, "ids": frozenset()})


def where(model):
    loc = chat.session_inference_location(
        {"model": model, "agent_type": "gaia"},
        None,
        registry=SimpleNamespace(get=lambda _t: None),
    )
    return loc and loc.remote


def add_provider(base_url="https://api.venice.ai/v1", name="Venice"):
    cloud_providers.save(cloud_providers.new_entry(name, base_url))


def active(model):
    db = ChatDatabase(":memory:")
    try:
        db.set_setting("custom_model", model)
        return providers._active_view(db)
    finally:
        db.close()


class TestModelPlace:
    @pytest.mark.parametrize(
        "model",
        ["opencode.big-model", "Qwen3.5-9B-GGUF", "smart-router", "user.Mine-1.0", ""],
    )
    def test_an_unlisted_id_is_unknown_on_a_cold_start(self, model):
        assert where(model) is None

    @pytest.mark.parametrize("model", [r.model_id for r in lc.MODELS.values()])
    def test_every_model_gaia_declares_is_local_on_a_cold_start(self, model):
        assert where(model) is False

    def test_a_model_the_user_added_is_local_on_a_cold_start(self, monkeypatch):
        monkeypatch.setattr(
            lc, "find_model_requirement", lambda m: m == "user.Mine-1.0" or None
        )
        assert where("user.Mine-1.0") is False

    def test_a_listed_local_model_stays_local_after_a_restart(self, monkeypatch):
        lc.record_cloud_models({"data": [LOCAL, CLOUD]})
        assert where(LOCAL["id"]) is False
        assert where(CLOUD["id"]) is True
        restart(monkeypatch)
        assert where(LOCAL["id"]) is False
        assert where("user." + LOCAL["id"].lower()) is False
        assert where(CLOUD["id"]) is None

    def test_a_later_list_that_disagrees_wins(self, monkeypatch):
        lc.record_cloud_models({"data": [LOCAL]})
        lc.record_cloud_models({"data": [{**LOCAL, "recipe": "collection.router"}]})
        assert where(LOCAL["id"]) is None
        restart(monkeypatch)
        assert where(LOCAL["id"]) is None

    def test_a_router_and_a_twin_are_never_local(self):
        lc.record_cloud_models(
            {
                "data": [
                    {"id": "smart-router", "recipe": "collection.router"},
                    {"id": "user.Twin", "recipe": "llamacpp"},
                    {"id": "twin", "recipe": "cloud"},
                ]
            }
        )
        assert where("smart-router") is None
        assert where("user.Twin") is None

    def test_a_damaged_file_confirms_nothing_and_is_rewritten(self, monkeypatch):
        path = listed_models._path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("[]", encoding="utf-8")
        assert where(LOCAL["id"]) is None
        lc.record_cloud_models({"data": [LOCAL]})
        assert json.loads(path.read_text(encoding="utf-8")) == {
            "local": [LOCAL["id"].lower()]
        }

    def test_an_unchanged_list_is_not_written_again(self, monkeypatch):
        lc.record_cloud_models({"data": [LOCAL]})
        monkeypatch.setattr(listed_models, "_save", lambda _i: pytest.fail("rewrote"))
        lc.record_cloud_models({"data": [LOCAL]})

    def test_session_responses_are_null_and_never_ask_lemonade(self, monkeypatch):
        monkeypatch.setattr(
            providers, "_lemonade", lambda *_a, **_k: pytest.fail("asked Lemonade")
        )
        with_app = TestClient(create_app(db_path=":memory:"))
        with_app.put("/api/settings", json={"custom_model": ""})
        created = with_app.post(
            "/api/sessions", json={"title": "t", "model": CLOUD["id"]}
        ).json()
        body = with_app.get(f"/api/sessions/{created['id']}").json()
        assert body["inference_remote"] is None
        assert body["inference_provider"] is None


class TestActiveView:
    def test_unknown_while_the_list_cannot_be_read(self):
        view = active(CLOUD["id"])
        assert view["inference_remote"] is None
        assert view["images_remote"] is None
        assert "local" not in view["label"]

    @pytest.mark.parametrize("model", ["My-GGUF", "Some-Model-GGUF"])
    def test_an_unplaced_plain_name_never_reads_as_local(self, model):
        """``place`` follows our answer, not the prefix-less-means-local guess."""
        view = active(model)
        assert view["inference_remote"] is None
        assert view["place"] is None

    def test_reads_the_list_once_to_settle_a_plain_local_name(self, monkeypatch):
        reads = []

        def listing(_method, path, *_a, **_k):
            reads.append(path)
            return 200, {"data": [{"id": "My-GGUF", "recipe": "llamacpp"}]}

        monkeypatch.setattr(providers, "_lemonade", listing)
        assert active("My-GGUF")["inference_remote"] is False
        assert active("My-GGUF")["inference_remote"] is False
        assert reads == ["models?show_all=true"]

    @pytest.mark.parametrize(
        "base_url,network",
        [
            ("https://localhost:8443/v1", "this_pc"),
            ("https://127.0.0.1/v1", "this_pc"),
            ("https://[::1]:9/v1", "this_pc"),
            ("https://192.168.1.20/v1", "local_network"),
            ("https://[fd00::1]/v1", "local_network"),
            ("https://ai.localhost/v1", "this_pc"),
            ("https://10.1.2.3/v1", "local_network"),
            ("https://172.16.0.9/v1", "local_network"),
            ("https://[::ffff:192.168.1.20]/v1", "local_network"),
            ("https://8.8.8.8/v1", "internet"),
            ("https://[2606:4700::1111]/v1", "internet"),
            ("https://studio.local/v1", None),
            ("https://nas/v1", None),
            ("https://ai.internal/v1", None),
            ("https://api.venice.ai/v1", None),
            ("https://0.0.0.0/v1", None),
            ("https://[::]/v1", None),
            ("https://169.254.1.1/v1", None),
            ("https://[fe80::1]/v1", None),
            ("https://100.64.0.1/v1", None),
            ("https://172.32.0.1/v1", "internet"),
            ("https://203.0.113.5/v1", None),
        ],
    )
    def test_places_an_added_provider_without_its_address(
        self, base_url, network, monkeypatch
    ):
        monkeypatch.setattr(
            socket, "getaddrinfo", lambda *_a, **_k: pytest.fail("looked a name up")
        )
        add_provider(base_url)
        view = active("venice.some-model")
        assert view["inference_remote"] is True
        assert view["inference_provider"] == "venice"
        assert view["inference_provider_name"] == "Venice"
        assert view["inference_provider_network"] == network
        assert base_url not in json.dumps(view)

    def test_a_built_in_provider_has_no_network(self):
        assert active("fireworks.x")["inference_provider_network"] is None


class TestHybrid:
    @staticmethod
    def _save(cheap=GEMMA, strong=QWEN, classifier=GEMMA):
        GaiaConfig(
            hybrid_cheap_model=cheap,
            hybrid_strong_model=strong,
            hybrid_classifier_model=classifier,
        ).save()

    def test_a_cloud_classifier_makes_local_models_remote(self):
        self._save(classifier="fireworks.small")
        assert where("hybrid") is True
        view = active("hybrid")
        assert view["remote"] is True
        assert view["inference_provider"] == "fireworks"

    def test_two_providers_are_remote_without_a_name(self):
        self._save(cheap="fireworks.a", strong="amd.b", classifier="amd.b")
        view = active("hybrid")
        assert view["remote"] is view["inference_remote"] is True
        for key in ("provider_name", "inference_provider", "inference_provider_name"):
            assert view[key] is None
        assert view["inference_description"] is None
        assert view["label"] == "Hybrid"

    def test_an_unknown_model_beside_a_cloud_one_leaves_the_provider_unnamed(self):
        self._save(cheap=CLOUD["id"], strong="amd.b", classifier="amd.b")
        view = active("hybrid")
        assert view["inference_remote"] is True
        assert view["inference_provider"] is None

    def test_an_unknown_classifier_is_not_local(self):
        self._save(classifier=CLOUD["id"])
        assert where("hybrid") is None
        assert active("hybrid")["place"] is None

    def test_a_cloud_classifier_never_runs_on_this_pc(self):
        """The data-stays-here check counts the classifier, which reads the text too."""
        from gaia.llm import local_model

        self._save(classifier="fireworks.small")
        assert local_model.cloud_provider_of("hybrid") == "fireworks"
        assert local_model.runs_on_this_pc("hybrid") is False
        assert chat._runs_on_this_pc("hybrid") is False
        assert active("hybrid")["place"] == "cloud"

    @pytest.mark.parametrize(
        "cheap,downloaded,expected",
        [
            (
                lc.SMALL_DEFAULT_MODEL_NAME,
                {lc.SMALL_DEFAULT_MODEL_NAME, GEMMA},
                lc.SMALL_DEFAULT_MODEL_NAME,
            ),
            (lc.SMALL_DEFAULT_MODEL_NAME, {GEMMA}, GEMMA),
            (QWEN, {QWEN, GEMMA}, GEMMA),
            ("fireworks.a", {GEMMA}, GEMMA),
        ],
    )
    def test_local_only_work_never_runs_on_a_cloud_classifier(
        self, monkeypatch, cheap, downloaded, expected
    ):
        from gaia.llm import local_model

        self._save(cheap=cheap, classifier="fireworks.small")
        monkeypatch.setattr(lc, "resolve_chat_model", lambda *_a, **_k: "hybrid")
        monkeypatch.setattr(lc, "resolve_default_chat_model", lambda *_a, **_k: GEMMA)
        monkeypatch.setattr(
            local_model, "downloaded_on_this_pc", downloaded.__contains__
        )
        assert local_model.local_chat_model() == expected

    def test_a_hybrid_default_with_a_cloud_classifier_is_refused(self, monkeypatch):
        """No local model to fall back to: refuse rather than read on the classifier."""
        from gaia.llm import local_model

        self._save(cheap="fireworks.a", classifier="fireworks.small")
        monkeypatch.setattr(lc, "resolve_chat_model", lambda *_a, **_k: "hybrid")
        monkeypatch.setattr(
            lc, "resolve_default_chat_model", lambda *_a, **_k: "hybrid"
        )
        monkeypatch.setattr(local_model, "downloaded_on_this_pc", lambda _m: True)
        with pytest.raises(local_model.NotALocalModelError):
            local_model.local_chat_model()

    def test_all_local_stays_local(self):
        self._save()
        view = active("hybrid")
        assert view["inference_remote"] is False
        assert view["images_remote"] is False


class TestImages:
    @staticmethod
    def _images(view):
        return view["images_remote"], view["images_provider"]

    def test_a_local_chat_reads_images_here(self):
        assert self._images(active(GEMMA)) == (False, "lemonade")

    def test_a_chosen_cloud_vision_model_is_remote_under_a_local_chat(self):
        GaiaConfig(vision_model="fireworks.vl").save()
        view = active(GEMMA)
        assert view["inference_remote"] is False
        assert self._images(view) == (True, "fireworks")
        assert view["images_provider_name"] == "Fireworks AI"

    def test_a_chosen_local_vision_model_stays_here_under_a_cloud_chat(self):
        GaiaConfig(vision_model=GEMMA, last_model="fireworks.x").save()
        assert self._images(active("fireworks.x")) == (False, "lemonade")

    def test_a_chosen_unlisted_vision_model_is_unknown(self):
        GaiaConfig(vision_model=CLOUD["id"]).save()
        assert self._images(active(GEMMA)) == (None, None)

    def test_a_cloud_chat_may_read_images_until_its_labels_are_known(self):
        assert self._images(active("fireworks.x")) == (True, "fireworks")

    @pytest.mark.parametrize("labels,remote", [(["vision"], True), (["chat"], False)])
    def test_a_cloud_chats_labels_decide(self, labels, remote):
        lc.record_cloud_models(
            {"data": [{"id": "fireworks.x", "recipe": "cloud", "labels": labels}]}
        )
        assert active("fireworks.x")["images_remote"] is remote

    def test_an_added_provider_is_not_asked(self):
        add_provider()
        lc.record_cloud_models({"data": [{"id": "venice.x", "recipe": "cloud"}]})
        assert self._images(active("venice.x")) == (True, "venice")

    def test_the_model_chat_reopens_on_counts_too(self):
        GaiaConfig(last_model="fireworks.x").save()
        assert self._images(active(GEMMA)) == (True, "fireworks")

    @pytest.fixture(params=[lc.NPU_DEFAULT_MODEL_NAME, lc.NPU_LARGE_MODEL_NAME])
    def npu_default(self, request):
        """Chat starts on an NPU model nobody picked in the app; one reads images, one doesn't."""

        def save(**settings):
            npu = request.param
            GaiaConfig(default_model=npu, last_model=npu, **settings).save()
            return npu

        return save

    @pytest.mark.parametrize("vision", ["fireworks.vl", CLOUD["id"]])
    def test_a_chosen_vision_model_reads_for_chats_off_the_npu(
        self, npu_default, vision
    ):
        npu_default(vision_model=vision)
        assert lc.resolve_default_vision_model(GEMMA) == vision
        assert self._images(active("")) == (None, None)

    def test_an_npu_model_picked_for_every_chat_reads_here(self, npu_default):
        npu = npu_default(vision_model="fireworks.vl")
        assert active(npu)["images_remote"] is False

    @pytest.mark.parametrize("vision", [None, GEMMA])
    def test_an_npu_model_without_a_cloud_reader_stays_here(self, npu_default, vision):
        npu_default(vision_model=vision)
        assert active("")["images_remote"] is False

    @pytest.mark.parametrize("vision", [None, GEMMA])
    @pytest.mark.parametrize("model", [None, GEMMA, QWEN])
    def test_a_local_default_reads_images_here(self, model, vision):
        GaiaConfig(default_model=model, vision_model=vision).save()
        assert active("")["images_remote"] is False

    def test_a_cloud_reader_is_named_without_a_picked_model(self):
        GaiaConfig(vision_model="fireworks.vl").save()
        assert self._images(active("")) == (True, "fireworks")

    def test_images_nobody_reads_leave_nothing(self, monkeypatch):
        monkeypatch.setattr(lc, "resolve_default_vision_model", lambda _m=None: None)
        assert active(GEMMA)["images_remote"] is False


class TestUpkeepByHand:
    @pytest.fixture
    def run(self, monkeypatch):
        db = ChatDatabase(":memory:")
        app = FastAPI()
        app.include_router(memory.router)
        app.dependency_overrides[get_db] = lambda: db
        ran = MagicMock()
        counts = ("consolidated", "windows", "extracted_items")
        pairs = ("pairs_checked", "reinforced", "contradicted", "weakened", "neutral")

        def answer(keys):
            return lambda **_k: ran() and dict.fromkeys(keys, 0)

        monkeypatch.setattr(memory, "_consolidate_fn", answer(counts))
        monkeypatch.setattr(memory, "_reconcile_fn", answer(pairs))

        def go(agent_model, active_model, remote=False):
            db.set_setting("custom_model", active_model)
            loc = InferenceLocation("x", agent_model, remote=remote)
            agent = SimpleNamespace(_inference_location=lambda: loc)
            monkeypatch.setattr(
                memory,
                "_confirm_upkeep_fn",
                lambda: MemoryMixin._confirm_upkeep_model(agent),
            )
            with TestClient(app, headers={"X-Gaia-UI": "1"}) as client:
                answers = [
                    client.post(f"/api/memory/{job}")
                    for job in ("consolidate", "reconcile")
                ]
            for answer in answers:
                if answer.status_code == 409:
                    assert answer.json()["detail"] == THIS_PC_ONLY
            return {a.status_code for a in answers}, ran.call_count

        yield go
        db.close()

    def test_another_cloud_model_is_refused(self, run):
        assert run("fireworks.x", GEMMA, remote=True) == ({409}, 0)

    def test_a_model_nobody_can_place_is_refused(self, run):
        assert run(CLOUD["id"], GEMMA) == ({409}, 0)

    def test_the_active_cloud_model_is_refused(self, run):
        assert run("fireworks.x", "fireworks.x", remote=True) == ({409}, 0)

    def test_a_hybrid_chats_routed_model_is_refused(self, run):
        assert run("amd.DeepSeek-V4.1-Flash", "hybrid", remote=True) == ({409}, 0)

    def test_an_agent_that_cannot_say_where_it_runs_is_refused(self, run, monkeypatch):
        assert run(QWEN, QWEN) == ({200}, 2)
        monkeypatch.setattr(memory, "_confirm_upkeep_fn", None)
        with pytest.raises(HTTPException) as refused:
            memory.trigger_consolidation(max_sessions=1)
        assert (refused.value.status_code, refused.value.detail) == (409, THIS_PC_ONLY)

    def test_a_listed_local_model_runs(self, run, monkeypatch):
        listed = {"data": [LOCAL, CLOUD]}
        monkeypatch.setattr(lc.LemonadeClient, "list_models", lambda *_a, **_k: listed)
        assert run(LOCAL["id"], GEMMA) == ({200}, 2)
        assert run(CLOUD["id"], CLOUD["id"]) == ({409}, 2)

    def test_reconcile_with_no_chat_open_follows_the_same_rule(self, monkeypatch):
        monkeypatch.setattr(memory, "_reconcile_fn", None)
        monkeypatch.setattr(memory, "_get_store", MagicMock())
        # Past the downloaded-model check, the this-PC check still refuses a cloud model.
        monkeypatch.setattr(memory, "local_chat_model", lambda: CLOUD["id"])
        monkeypatch.setattr(
            "gaia.agents.base.memory.reconcile_memories",
            lambda _store, classify, **_k: classify("two memories"),
        )
        client = MagicMock()
        monkeypatch.setattr("gaia.llm.create_client", client)
        with pytest.raises(HTTPException) as refused:
            memory.trigger_reconciliation(max_pairs=1)
        assert (refused.value.status_code, refused.value.detail) == (409, THIS_PC_ONLY)
        client.assert_not_called()

    def test_a_local_agent_runs_whatever_is_active(self, run):
        assert run(QWEN, "fireworks.x") == ({200}, 2)
