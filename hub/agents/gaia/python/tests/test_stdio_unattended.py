# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""A query on stdin that nobody can be asked about keeps its images here."""

import io
import json
import sys
import threading
from types import SimpleNamespace

import pytest
from gaiapy import stdio

from gaia.agents.tools.rag_tools import note_library
from gaia.llm import image_gate
from gaia.llm.image_gate import (
    current_gate,
    image_left_unread,
    images_withheld_from,
    in_gated_run,
)

CLOUD = "fireworks.vision"
LIBRARY = {"complete": True, "files": [{"path": "/lib/a.pdf", "image_reader": "x"}]}


@pytest.fixture(autouse=True)
def cloud_reader(monkeypatch):
    """The reader runs off this PC and nobody picked it in Settings."""
    monkeypatch.setattr(image_gate, "_runs_here", lambda *_a: False)
    monkeypatch.setattr(image_gate, "picked_in_settings", lambda _model: False)


def _line(text="look at a.png", **fields):
    return json.dumps({stdio.QUERY_KEY: text, **fields})


class _Reader:
    """An agent that opens one picture a turn and says whether it was read."""

    def __init__(self, config=None):
        self.console = None
        self.conversation_history = []
        self.seen = []

    def process_query(self, query):
        who = images_withheld_from(CLOUD)
        if who:
            image_left_unread("/pics/a.png", who)
        self.seen.append((query, who, in_gated_run(), vars(self).get("library_files")))
        return {"answer": "done"}


def _main(monkeypatch, *lines, agent=_Reader):
    """The events ``stdio.main`` writes for *lines*, and the agent it ran."""
    import gaiapy.agent as agent_mod

    built = []

    def build(config=None):
        built.append(agent(config))
        return built[-1]

    class _Exit(Exception):
        pass

    def leave(_out):
        raise _Exit

    monkeypatch.setattr(agent_mod, "GaiaAgent", build)
    monkeypatch.setattr(agent_mod, "GaiaAgentConfig", lambda **_kwargs: None)
    monkeypatch.setattr(stdio, "_configure_logging", lambda out, dev=False: None)
    monkeypatch.setattr(stdio, "_model_state_event", lambda _agent: {"type": "status"})
    monkeypatch.setattr(stdio, "_drain_memory", lambda _agent: None)
    monkeypatch.setattr(stdio, "_exit_cleanly", leave)
    monkeypatch.setattr(
        "gaia.agents.base.history.SessionHistory.prepare", lambda *a, **k: None
    )
    wire = io.StringIO()
    monkeypatch.setattr(sys, "stdin", io.StringIO("\n".join(lines) + "\n"))
    monkeypatch.setattr(sys, "stdout", wire)
    with pytest.raises(_Exit):
        stdio.main([])
    return [json.loads(line) for line in wire.getvalue().splitlines()], built[0]


def _unread(events):
    return [image for e in events for image in e.get("images_unread") or ()]


def test_an_unattended_query_sends_no_image_away_and_names_it(monkeypatch):
    events, agent = _main(monkeypatch, _line(unattended=True, library_files=LIBRARY))

    query, who, gated, library = agent.seen[0]
    assert query == "look at a.png"
    assert who and gated
    assert library.complete is True
    assert {image["file"] for image in _unread(events)} == {"/pics/a.png"}
    assert {image["kind"] for image in _unread(events)} == {"not_picked"}
    assert events[-1]["type"] == "final"
    assert events[-2].get("images_unread"), "named ahead of the terminal event"


def test_the_image_model_picked_in_settings_reads_it(monkeypatch):
    monkeypatch.setattr(image_gate, "picked_in_settings", lambda model: model == CLOUD)
    events, agent = _main(monkeypatch, _line(unattended=True, library_files=LIBRARY))

    assert agent.seen[0][1] is None
    assert _unread(events) == []


def test_the_next_query_is_a_persons_again(monkeypatch):
    events, agent = _main(
        monkeypatch, _line(unattended=True, library_files=LIBRARY), _line("and now?")
    )

    assert agent.seen[1] == ("and now?", None, False, None)
    assert [e["type"] for e in events].count("final") == 2


def test_what_the_agent_was_told_of_the_library_before_comes_back():
    agent = SimpleNamespace()
    note_library(agent, None)
    before = agent.library_files
    run = stdio.UnattendedRun(stdio.UnattendedQuery("hi", LIBRARY))

    with run.begin(agent):
        assert agent.library_files.complete is True
        assert current_gate() is run.gate
    run.end(agent)

    assert agent.library_files is before


def test_a_run_that_fails_still_names_the_image(monkeypatch):
    class _Failing(_Reader):
        def process_query(self, query):
            super().process_query(query)
            raise RuntimeError("model went away")

    events, _agent = _main(monkeypatch, _line(unattended=True), agent=_Failing)

    assert events[-1]["type"] == "error"
    assert events[-2].get("images_unread")


def test_without_a_library_list_no_library_file_leaves_this_pc(monkeypatch):
    _events, agent = _main(monkeypatch, _line(unattended=True))

    library = agent.seen[0][3]
    assert library.complete is False


@pytest.mark.parametrize("value", [True, None, "false", 0, 1])
def test_anything_but_false_counts_as_unattended(value):
    parsed = stdio.parse_query(_line("hi", unattended=value))
    assert parsed == stdio.UnattendedQuery("hi")


def test_a_plain_or_attended_query_is_just_its_text():
    assert stdio.parse_query(_line("hi")) == "hi"
    assert stdio.parse_query(_line("hi", unattended=False)) == "hi"


def test_a_stop_ends_what_was_allowed(monkeypatch):
    monkeypatch.setattr(image_gate, "picked_in_settings", lambda _model: True)
    run = stdio.UnattendedRun(stdio.UnattendedQuery("hi"))
    state = stdio.PermissionState()
    handler = SimpleNamespace(
        cancelled=threading.Event(),
        reset_tool_approvals=lambda: None,
    )
    state._handler = handler
    run.attach(handler)
    assert run.gate.withheld_from(CLOUD) is None

    state.cancel_active("host asked to cancel")

    assert run.gate.withheld_from(CLOUD)


def test_a_turn_that_ended_by_itself_lets_a_document_finish(monkeypatch):
    monkeypatch.setattr(image_gate, "picked_in_settings", lambda _model: True)
    run = stdio.UnattendedRun(stdio.UnattendedQuery("hi"))
    handler = SimpleNamespace(cancelled=threading.Event())
    run.attach(handler)

    stdio.PermissionState().end_turn(handler)

    assert run.gate.withheld_from(CLOUD) is None
