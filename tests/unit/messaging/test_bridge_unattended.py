# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""A turn GAIA starts by itself tells its agent that nobody can be asked."""

import json
from dataclasses import replace

import pytest

from gaia.config import GaiaConfig
from gaia.messaging import unattended
from gaia.messaging.bridge import (
    LIBRARY_FILES_KEY,
    QUERY_KEY,
    UNATTENDED_KEY,
    AgentChannel,
    Turn,
)

from .test_bridge import FakeProc, _wait_for

LIBRARY = {"complete": True, "files": []}
CLOUD = "fireworks.vision"


@pytest.fixture(autouse=True)
def library(monkeypatch):
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files", lambda: dict(LIBRARY)
    )


@pytest.fixture
def started():
    """A channel whose agent has not said anything yet."""
    proc, seen = FakeProc(), []
    channel = AgentChannel(
        on_event=lambda event, turn: seen.append(event),
        spawn=lambda: proc,
        poll_seconds=0.01,
    )
    channel.start()
    yield channel, proc, seen
    channel.close()


def _ping(**fields):
    return {"type": "status", "message": "", "model_id": "local-model", **fields}


def test_the_agent_gets_the_rule_with_the_question(started):
    channel, proc, _seen = started
    proc.stdout.emit(_ping(unattended=True))

    channel.submit(Turn(text="look", unattended=True))

    assert _wait_for(lambda: proc.stdin.lines)
    assert json.loads(proc.stdin.lines[0]) == {
        QUERY_KEY: "look",
        UNATTENDED_KEY: True,
        LIBRARY_FILES_KEY: LIBRARY,
    }


def test_nothing_is_sent_before_the_agent_says_what_it_takes(started):
    channel, proc, _seen = started
    channel.submit(Turn(text="look", unattended=True))
    assert not _wait_for(lambda: proc.stdin.lines, timeout=0.2)

    proc.stdout.emit(_ping(unattended=True))

    assert _wait_for(lambda: proc.stdin.lines)


def test_a_persons_message_waits_for_nothing_and_says_nothing_more(started):
    channel, proc, _seen = started
    channel.submit(Turn(text="hi"))

    assert _wait_for(lambda: proc.stdin.lines)
    assert json.loads(proc.stdin.lines[0]) == {QUERY_KEY: "hi"}


def test_an_agent_too_old_for_the_rule_ends_the_turn_with_the_reason(
    started, monkeypatch
):
    channel, proc, seen = started
    monkeypatch.setattr(unattended, "why_not_run", lambda model, argv: f"old: {model}")
    proc.stdout.emit(_ping())

    channel.submit(Turn(text="look", unattended=True))

    assert _wait_for(lambda: any(e["type"] == "error" for e in seen))
    assert seen[-1]["detail"] == "old: local-model"
    assert proc.stdin.lines == []


def test_an_old_agent_whose_reader_is_allowed_gets_the_plain_question(
    started, monkeypatch
):
    channel, proc, _seen = started
    monkeypatch.setattr(unattended, "why_not_run", lambda model, argv: None)
    proc.stdout.emit(_ping())

    channel.submit(Turn(text="look", unattended=True))

    assert _wait_for(lambda: proc.stdin.lines)
    assert json.loads(proc.stdin.lines[0]) == {QUERY_KEY: "look"}


def test_an_agent_that_never_starts_ends_the_turn():
    proc, seen = FakeProc(), []
    channel = AgentChannel(
        on_event=lambda event, turn: seen.append(event),
        spawn=lambda: proc,
        idle_limit=0.05,
        poll_seconds=0.01,
    )
    channel.start()
    try:
        channel.submit(Turn(text="look", unattended=True))
        assert _wait_for(lambda: any(e["type"] == "error" for e in seen))
        assert "did not start" in seen[-1]["detail"]
        assert proc.stdin.lines == []
    finally:
        channel.close()


# ----------------------------------------------------------------------
# An agent too old for the rule
# ----------------------------------------------------------------------


@pytest.fixture
def reader(monkeypatch):
    """Sets who reads images, and whether they were picked in Settings."""

    def choose(model, *, off=None, local=False, picked=False, chat="local-model"):
        config = replace(
            GaiaConfig(),
            default_model=chat,
            last_model=chat,
            vision_model=model if picked else None,
        )
        monkeypatch.setattr("gaia.config.GaiaConfig.load", lambda: config)
        monkeypatch.setattr(
            "gaia.llm.lemonade_client.LemonadeClient", lambda **_kwargs: None
        )
        monkeypatch.setattr(
            "gaia.llm.lemonade_client.vision_reader", lambda *_a: (model, off)
        )
        monkeypatch.setattr(
            "gaia.llm.inference_location.listed_as_local", lambda _model: local
        )

    return choose


def test_it_runs_with_a_reader_on_this_pc_or_none(reader):
    reader("local-vision", local=True)
    assert unattended.why_not_run("local-model", []) is None
    reader(None, off="no image model")
    assert unattended.why_not_run("local-model", []) is None


def test_it_runs_with_the_reader_picked_in_settings(reader):
    reader(CLOUD, picked=True)
    assert unattended.why_not_run("local-model", []) is None


def test_it_is_refused_with_any_other_reader(reader):
    reader(CLOUD)
    why = unattended.why_not_run("local-model", [])
    assert "Fireworks" in why and "Update GAIA" in why


@pytest.mark.parametrize(
    "library",
    [
        {"complete": False, "files": []},
        {"complete": True, "files": [{"path": "/a.pdf", "image_reader": "this_pc"}]},
    ],
)
def test_it_is_refused_while_a_library_file_may_have_a_stricter_rule(
    reader, monkeypatch, library
):
    reader(CLOUD, picked=True)
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files", lambda: dict(library)
    )
    assert unattended.why_not_run("local-model", [])


def test_it_is_refused_when_each_question_picks_its_own_model(reader):
    reader("local-vision", local=True, chat="hybrid")
    assert unattended.why_not_run("local-model", [])
    reader("local-vision", local=True)
    assert unattended.why_not_run("local-model", ["gaia-agent", "--model", "hybrid"])
