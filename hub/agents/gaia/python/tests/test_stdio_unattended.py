# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""A query on stdin says which images may leave this PC.

One nobody can be asked about sends them only to the model picked in Settings, and
a library file keeps its own rule whoever sent the query.
"""

import contextvars
import hashlib
import io
import json
import sys
import threading
from types import SimpleNamespace

import pytest
from gaia_reference import stdio

from gaia.agents.tools.rag_tools import note_read_before, own_reading
from gaia.llm import image_gate
from gaia.llm.image_gate import (
    current_gate,
    image_left_unread,
    images_withheld_from,
    in_gated_run,
    reading_document,
)
from gaia.llm.library_files import gate_in_run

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
    import gaia_reference.agent as agent_mod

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


def test_the_next_query_is_a_persons_again_and_the_list_stays(monkeypatch):
    events, agent = _main(
        monkeypatch, _line(unattended=True, library_files=LIBRARY), _line("and now?")
    )

    query, who, gated, library = agent.seen[1]
    assert (query, who, gated) == ("and now?", None, False)
    assert library.complete is True
    assert [e["type"] for e in events].count("final") == 2


@pytest.fixture
def kept_here(tmp_path):
    """A library file for this PC only, and what the host says of the library."""
    path = tmp_path / "book.pdf"
    path.write_bytes(b"book")
    sha256 = hashlib.sha256(b"book").hexdigest()
    entry = {"path": str(path), "image_reader": "this_pc", "sha256": sha256}
    return str(path), {"complete": True, "files": [entry]}


@pytest.mark.parametrize("unattended", [True, False])
@pytest.mark.parametrize("read_before", [True, False])
def test_work_a_query_leaves_behind_keeps_the_librarys_rules(
    monkeypatch, kept_here, read_before, unattended
):
    """A slow index or a folder watcher reads the file once the query is over."""
    monkeypatch.setattr(image_gate, "picked_in_settings", lambda _model: True)
    path, library = kept_here
    agent = SimpleNamespace()
    if read_before:
        note_read_before(agent, [path])
    run = stdio.ImageRuleRun(stdio.ImageRuleQuery("hi", library, unattended))
    over, late = threading.Event(), []

    def who():
        with own_reading(agent, None, path):
            return images_withheld_from(CLOUD)

    def work():
        over.wait(10)
        late.append(who())

    with run.begin(agent):
        assert current_gate() is run.gate
        during = who()
        context = contextvars.copy_context()
        worker = threading.Thread(target=lambda: context.run(work))
        worker.start()
        run.gate.run_over()
    over.set()
    worker.join()
    late.append(who())  # as a watcher, which has left the run's gate behind

    assert during and late == [during, during]


def test_an_agent_built_during_a_query_knows_the_library_from_the_start(monkeypatch):
    built = []

    def follow(agent, settings):
        built.append(settings)
        return agent

    monkeypatch.setattr(stdio, "follow_settings", follow)
    _main(monkeypatch, _line(library_files=LIBRARY), _line("next"))

    assert built[0]["library_files"] == LIBRARY
    assert "library_files" not in built[1]


def test_a_persons_query_keeps_a_library_picture_here_and_names_it(
    monkeypatch, kept_here
):
    path, library = kept_here

    class _Opens(_Reader):
        def process_query(self, query):
            own = gate_in_run(self, path)
            image_left_unread(path, own.withheld_from(CLOUD), own.rule)
            return super().process_query(query)

    events, agent = _main(monkeypatch, _line(library_files=library), agent=_Opens)

    assert agent.seen[0][1:3] == (None, True), "any other image goes as before"
    assert {(i["kind"], i["file"]) for i in _unread(events)} == {("file_rule", path)}
    assert events[-1]["type"] == "final"


@pytest.mark.parametrize("picked", [True, False])
def test_a_picture_without_a_stored_reader_goes_to_the_one_in_settings(
    monkeypatch, kept_here, picked
):
    monkeypatch.setattr(image_gate, "picked_in_settings", lambda _model: picked)
    path, library = kept_here
    library["files"][0]["image_reader"] = None
    agent = SimpleNamespace()
    run = stdio.ImageRuleRun(stdio.ImageRuleQuery("hi", library))

    with run.begin(agent):
        own = gate_in_run(agent, path)
        assert (own.withheld_from(CLOUD) is None) is picked
    assert own.rule == image_gate.NOT_PICKED


def test_a_list_that_isnt_whole_keeps_a_picture_here_and_says_maybe(tmp_path):
    photo = tmp_path / "photo.png"
    photo.write_bytes(b"photo")
    agent = SimpleNamespace()
    library = {"complete": False, "files": []}
    run = stdio.ImageRuleRun(stdio.ImageRuleQuery("hi", library))

    with run.begin(agent):
        own = gate_in_run(agent, str(photo))
        assert own.withheld_from(CLOUD)
    assert own.rule == image_gate.MAYBE


def test_a_persons_query_names_a_document_it_kept_here(kept_here):
    path, library = kept_here
    agent = SimpleNamespace()
    run = stdio.ImageRuleRun(stdio.ImageRuleQuery("hi", library))

    with run.begin(agent), own_reading(agent, None, path), reading_document(path):
        assert images_withheld_from(CLOUD)
        image_left_unread()

    (event,) = run.left_out()
    (image,) = event["images_unread"]
    assert (image["kind"], image["file"]) == ("file_rule", path)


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
    assert parsed == stdio.ImageRuleQuery("hi", unattended=True)


def test_a_plain_or_attended_query_is_just_its_text():
    assert stdio.parse_query(_line("hi")) == "hi"
    assert stdio.parse_query(_line("hi", unattended=False)) == "hi"


@pytest.mark.parametrize("told", [LIBRARY, None, "all of it"])
def test_a_library_list_counts_without_anything_beside_it(told):
    parsed = stdio.parse_query(_line("hi", library_files=told))
    assert parsed == stdio.ImageRuleQuery("hi", told)


def test_a_stop_ends_what_was_allowed(monkeypatch):
    monkeypatch.setattr(image_gate, "picked_in_settings", lambda _model: True)
    run = stdio.ImageRuleRun(stdio.ImageRuleQuery("hi", unattended=True))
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
    run = stdio.ImageRuleRun(stdio.ImageRuleQuery("hi", unattended=True))
    handler = SimpleNamespace(cancelled=threading.Event())
    run.attach(handler)

    stdio.PermissionState().end_turn(handler)

    assert run.gate.withheld_from(CLOUD) is None
