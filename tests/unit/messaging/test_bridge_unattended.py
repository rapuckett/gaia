# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Every turn tells its agent whose images may go where.

One GAIA starts by itself also says that nobody can be asked.
"""

import json
import threading
from dataclasses import replace

import pytest

from gaia.config import GaiaConfig
from gaia.messaging import unattended
from gaia.messaging.bridge import (
    CONTROL_CANCEL,
    CONTROL_KEY,
    LIBRARY_FILES_KEY,
    QUERY_KEY,
    RULE_NOT_CHECKED,
    STOPPED_BEFORE_START,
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


def test_a_persons_message_waits_for_nothing_and_brings_the_librarys_rules(started):
    channel, proc, _seen = started
    channel.submit(Turn(text="hi"))

    assert _wait_for(lambda: proc.stdin.lines)
    assert json.loads(proc.stdin.lines[0]) == {
        QUERY_KEY: "hi",
        LIBRARY_FILES_KEY: LIBRARY,
    }


def _broken(*_args):
    raise RuntimeError("unexpected")


def test_a_persons_message_is_asked_when_the_library_cant_be_looked_up(
    started, monkeypatch
):
    channel, proc, _seen = started
    monkeypatch.setattr("gaia.ui.library_reading.saved_library_files", _broken)

    channel.submit(Turn(text="hi"))

    assert _wait_for(lambda: proc.stdin.lines)
    told = json.loads(proc.stdin.lines[0])[LIBRARY_FILES_KEY]
    assert told == {"complete": False, "files": []}


@pytest.mark.parametrize("breaks", ["query_fields", "why_not_run"])
def test_a_rule_that_cant_be_found_ends_that_turn_and_no_other(
    started, monkeypatch, breaks
):
    channel, proc, seen = started
    monkeypatch.setattr(unattended, breaks, _broken)
    proc.stdout.emit(_ping(unattended=breaks == "query_fields"))

    channel.submit(Turn(text="look", unattended=True))
    assert _wait_for(lambda: any(e["type"] == "error" for e in seen))
    assert seen[-1]["detail"] == RULE_NOT_CHECKED
    assert proc.stdin.lines == []

    channel.submit(Turn(text="hi"))
    assert _wait_for(lambda: proc.stdin.lines)
    assert json.loads(proc.stdin.lines[0])[QUERY_KEY] == "hi"


def _questions(proc):
    return [line for line in map(json.loads, proc.stdin.lines) if QUERY_KEY in line]


def test_a_turn_stopped_while_the_agent_starts_is_never_asked(started):
    channel, proc, seen = started
    channel.submit(Turn(text="look", unattended=True))
    assert _wait_for(lambda: channel.busy)

    channel.cancel()
    proc.stdout.emit(_ping(unattended=True))

    assert _wait_for(lambda: any(e["type"] == "error" for e in seen))
    assert seen[-1]["detail"] == STOPPED_BEFORE_START
    assert _wait_for(lambda: not channel.busy)
    channel.submit(Turn(text="and this?", unattended=True))
    assert _wait_for(lambda: _questions(proc))
    assert [q[QUERY_KEY] for q in _questions(proc)] == ["and this?"]


def test_a_stop_while_the_rule_is_looked_up_counts_too(started, monkeypatch):
    channel, proc, seen = started

    def stopped_meanwhile():
        channel.cancel()
        return {}

    monkeypatch.setattr(unattended, "library_field", stopped_meanwhile)

    channel.submit(Turn(text="hi"))

    assert _wait_for(lambda: any(e["type"] == "error" for e in seen))
    assert seen[-1]["detail"] == STOPPED_BEFORE_START
    assert _questions(proc) == []


def _stops(proc):
    lines = map(json.loads, proc.stdin.lines)
    return sum(line.get(CONTROL_KEY) == CONTROL_CANCEL for line in lines)


def test_a_stop_the_starting_agent_missed_is_sent_again(started):
    channel, proc, seen = started
    channel.submit(Turn(text="hi"))
    assert _wait_for(lambda: _questions(proc))
    channel.cancel()
    assert _stops(proc) == 1

    proc.stdout.emit({"type": "status", "message": "Developer mode enabled."})
    proc.stdout.emit(_ping())
    assert _wait_for(lambda: len(seen) == 2)
    assert _stops(proc) == 1, "it has not taken up the question yet"

    for number in range(5):
        proc.stdout.emit({"type": "status", "message": str(number)})
    assert _wait_for(lambda: len(seen) == 7)
    assert _stops(proc) == 4, "a few times, not for every event"


def test_a_stop_the_agent_got_is_not_sent_again(started):
    channel, proc, seen = started
    proc.stdout.emit(_ping())
    channel.submit(Turn(text="hi"))
    assert _wait_for(lambda: _questions(proc))
    proc.stdout.emit({"type": "token", "delta": "a"})
    assert _wait_for(lambda: any(e["type"] == "token" for e in seen))

    channel.cancel()
    proc.stdout.emit({"type": "token", "delta": "b"})
    proc.stdout.emit({"type": "final", "answer": ""})

    assert _wait_for(lambda: seen[-1]["type"] == "final")
    assert _stops(proc) == 1


def test_a_stop_for_a_turn_that_is_over_spares_the_next(started):
    channel, proc, _seen = started
    old, new = Turn(text="old"), Turn(text="new")
    channel._current = new

    channel._write_stop(old)
    assert _stops(proc) == 0
    channel._write_stop(new)
    assert _stops(proc) == 1


def test_a_stop_and_the_next_question_wait_for_each_other(started):
    channel, proc, _seen = started
    turn = Turn(text="old")
    channel._current = turn
    with channel._write_lock:
        stop = threading.Thread(target=channel._write_stop, args=(turn,))
        stop.start()
        channel._current = Turn(text="new")
    stop.join(5)
    assert _stops(proc) == 0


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
            "gaia.llm.inference_location.listed_as_local",
            lambda asked: local or asked == "local-model",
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


def test_it_is_refused_when_its_chat_model_would_read_them_elsewhere(reader):
    reader(None, off="no image model")
    assert "Fireworks" in unattended.why_not_run(CLOUD, [])
    assert unattended.why_not_run(None, []), "a model the agent didn't name"


def test_it_is_refused_when_each_question_picks_its_own_model(reader):
    reader("local-vision", local=True, chat="hybrid")
    assert unattended.why_not_run("local-model", [])
    reader("local-vision", local=True)
    assert unattended.why_not_run("local-model", ["gaia-agent", "--model", "hybrid"])


# ----------------------------------------------------------------------
# A person's message to that agent
# ----------------------------------------------------------------------

KEPT_HERE = {
    "complete": True,
    "files": [{"path": "/a.pdf", "image_reader": "this_pc", "sha256": "0" * 64}],
}


@pytest.fixture
def kept_here(monkeypatch):
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files", lambda: dict(KEPT_HERE)
    )


def test_the_person_hears_of_it_when_a_file_may_not_go_to_the_reader(reader, kept_here):
    reader(CLOUD)
    assert unattended.why_update("local-model", []) == (
        "The GAIA agent on your PC is too old to follow the image choices you made "
        "in Documents. Update GAIA on your PC in Settings › General › Updates."
    )
    reader(CLOUD, picked=True)
    assert unattended.why_update("local-model", [])


def test_the_person_hears_nothing_while_images_stay_here(reader, kept_here):
    reader("local-vision", local=True)
    assert unattended.why_update("local-model", []) is None
    reader(None, off="no image model")
    assert unattended.why_update("local-model", []) is None


def test_the_person_hears_of_it_when_the_chat_model_reads_elsewhere(reader, kept_here):
    reader(None, off="no image model")
    assert unattended.why_update(CLOUD, []) == unattended.UPDATE_AGENT


def test_the_person_hears_nothing_when_every_file_may_go(reader, monkeypatch):
    reader(CLOUD)
    assert unattended.why_update("local-model", []) is None
    files = [{**KEPT_HERE["files"][0], "image_reader": None}]
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files",
        lambda: {"complete": True, "files": files},
    )
    assert unattended.why_update("local-model", []) is None


@pytest.mark.parametrize(
    "library", [{"complete": False, "files": []}, {**KEPT_HERE, "complete": False}]
)
def test_the_person_hears_of_it_when_the_library_cant_be_told(
    reader, monkeypatch, library
):
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files", lambda: dict(library)
    )
    reader(CLOUD)
    assert unattended.why_update("local-model", [])
    reader("local-vision", local=True)
    assert unattended.why_update("local-model", []) is None


def test_the_person_hears_of_it_when_the_reader_cant_be_told(
    reader, kept_here, monkeypatch
):
    reader("local-vision", local=True, chat="hybrid")
    assert unattended.why_update("hybrid", [])
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files", lambda: dict(LIBRARY)
    )
    assert unattended.why_update("hybrid", []) is None


def _answered(channel, proc, seen, sender, **ping):
    """The note under the answer to one message from *sender*."""
    turn, before = Turn(text="hi", sender=sender), len(_questions(proc))
    channel.submit(turn)
    assert _wait_for(lambda: len(_questions(proc)) > before)
    ends = sum(e["type"] == "final" for e in seen)
    proc.stdout.emit(_ping(**ping))
    proc.stdout.emit({"type": "final", "answer": "ok"})
    assert _wait_for(lambda: sum(e["type"] == "final" for e in seen) > ends)
    assert _wait_for(lambda: not channel.busy)
    return turn.note


def test_each_chat_hears_it_once_and_its_message_is_still_asked(
    started, reader, kept_here
):
    reader(CLOUD)
    assert _answered(*started, "ann") == unattended.UPDATE_AGENT
    assert _answered(*started, "ann") == ""
    assert _answered(*started, "bob") == unattended.UPDATE_AGENT


def test_an_agent_that_takes_the_rules_is_not_called_old(started, reader, kept_here):
    reader(CLOUD)
    assert _answered(*started, "ann", unattended=True) == ""


def test_the_answer_is_shown_when_the_check_fails(started, monkeypatch):
    monkeypatch.setattr(unattended, "why_update", _broken)
    assert _answered(*started, "ann") == ""
