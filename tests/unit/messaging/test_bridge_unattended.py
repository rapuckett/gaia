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
from gaia.messaging import bridge, unattended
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
    proc.stdout.emit(_ping(unattended=True))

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
        return {LIBRARY_FILES_KEY: dict(LIBRARY)}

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
        "in Documents, so it reads no images here. Update GAIA on your PC in "
        "Settings › General › Updates."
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
    reader(CLOUD, picked=True)
    assert unattended.why_update("local-model", []) is None


def test_a_file_nobody_was_asked_about_goes_only_to_the_picked_model(
    reader, monkeypatch
):
    files = [{**KEPT_HERE["files"][0], "image_reader": None}]
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files",
        lambda: {"complete": True, "files": files},
    )
    reader(CLOUD)
    assert unattended.why_update("local-model", [])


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


class ExitingProc(FakeProc):
    """Like a real process, its output ends once it is terminated."""

    def terminate(self):
        super().terminate()
        self.stdout.eof()


class Agents:
    """A channel on an agent of the user's PC, and every child it started."""

    def __init__(self, monkeypatch, flags=("--no-vision",), ping=None):
        self.procs, self.images_off, self.seen = [], [], []
        self.ping = ping or {}  # what the installed agent says it takes
        self.starts = True
        self.stamp = 1
        monkeypatch.setattr(bridge, "_agent_stamp", lambda: self.stamp)
        monkeypatch.setattr(
            bridge, "_starts_without_images", lambda: "--no-vision" in flags
        )
        self.channel = AgentChannel(
            on_event=lambda event, turn: self.seen.append((event, turn)),
            spawn=self._spawn,
            poll_seconds=0.01,
            idle_limit=5,
        )
        self.channel.start()

    def _spawn(self):
        proc = ExitingProc()
        off = getattr(self, "channel", None) is not None and self.channel._images_off
        if off and not self.starts:
            proc.stdout.eof()
        else:
            proc.stdout.emit(_ping(**self.ping))
        self.procs.append(proc)
        self.images_off.append(off)
        return proc

    def send(self, text, sender="ann"):
        turn = Turn(text=text, sender=sender)
        self.channel.submit(turn)
        return turn

    def asked(self):
        """Each question with the child that got it."""
        return [
            (number, question[QUERY_KEY])
            for number, proc in enumerate(self.procs)
            for question in _questions(proc)
        ]

    def answer(self):
        self.procs[-1].stdout.emit({"type": "final", "answer": "ok"})

    def end_of(self, turn):
        ends = ("final", "error")
        assert _wait_for(
            lambda: any(t is turn and e["type"] in ends for e, t in self.seen)
        )
        assert _wait_for(lambda: not self.channel.busy)
        return [e for e, t in self.seen if t is turn and e["type"] in ends][-1]

    def ask(self, text, sender="ann"):
        """One message and its answer: ``(answer, note)``."""
        before = len(self.asked())
        turn = self.send(text, sender)
        assert _wait_for(lambda: len(self.asked()) > before)
        self.answer()
        return self.end_of(turn)["answer"], turn.note


@pytest.fixture
def agents(monkeypatch):
    made = []

    def make(**kwargs):
        made.append(Agents(monkeypatch, **kwargs))
        return made[-1]

    yield make
    for one in made:
        one.channel.close()


def test_an_old_agent_answers_without_an_image_reader(agents, reader, kept_here):
    reader(CLOUD)
    pc = agents()

    assert pc.ask("one") == ("ok", unattended.UPDATE_AGENT)
    assert pc.ask("two") == ("ok", "")
    assert pc.ask("three", "bob") == ("ok", unattended.UPDATE_AGENT)

    assert pc.images_off == [False, True], "one restart, before the first message"
    assert pc.asked() == [(1, "one"), (1, "two"), (1, "three")]
    assert pc.procs[0].terminated


@pytest.mark.parametrize("case", ["new agent", "reader here", "nothing stricter"])
def test_an_agent_keeps_its_reader_unless_all_three_hold(
    agents, reader, monkeypatch, case
):
    monkeypatch.setattr(
        "gaia.ui.library_reading.saved_library_files",
        lambda: dict(LIBRARY if case == "nothing stricter" else KEPT_HERE),
    )
    reader(
        "local-vision" if case == "reader here" else CLOUD, local=case == "reader here"
    )
    pc = agents(ping={UNATTENDED_KEY: True} if case == "new agent" else {})

    assert pc.ask("one") == ("ok", "")
    assert pc.images_off == [False]


def test_a_running_turn_ends_before_the_restart(agents, reader, monkeypatch):
    library = dict(LIBRARY)
    monkeypatch.setattr("gaia.ui.library_reading.saved_library_files", lambda: library)
    reader(CLOUD)
    pc = agents()
    first = pc.send("one")
    assert _wait_for(lambda: pc.asked() == [(0, "one")])
    library = dict(KEPT_HERE)
    second = pc.send("two")
    assert not _wait_for(lambda: pc.procs[0].terminated, timeout=0.2)

    pc.answer()

    assert _wait_for(
        lambda: any(e["type"] == "final" for e, t in pc.seen if t is first)
    )
    assert _wait_for(lambda: pc.asked() == [(0, "one"), (1, "two")])
    pc.answer()
    said = pc.end_of(second)["answer"]
    assert said == f"{bridge.IMAGES_RESTART_NOTICE}\n\nok"


def test_the_reader_is_back_once_nothing_stricter_is_left(agents, reader, monkeypatch):
    library = dict(KEPT_HERE)
    monkeypatch.setattr("gaia.ui.library_reading.saved_library_files", lambda: library)
    reader(CLOUD)
    pc = agents()
    pc.ask("one")
    library = dict(LIBRARY)
    assert pc.ask("two")[1] == ""
    library = dict(KEPT_HERE)
    reader("local-vision", local=True)
    assert pc.ask("three")[1] == ""
    reader(CLOUD)
    assert pc.ask("four")[1] == unattended.UPDATE_AGENT
    reader("local-vision", local=True)
    assert pc.ask("five")[1] == ""
    assert pc.images_off == [False, True, False, True, False]


def test_an_updated_agent_gets_its_reader_back(agents, reader, kept_here):
    reader(CLOUD)
    pc = agents()
    pc.ask("one")
    pc.stamp, pc.ping = 2, {UNATTENDED_KEY: True}
    assert pc.ask("two")[1] == ""
    assert pc.images_off == [False, True, False]


def test_another_old_agent_still_gets_no_reader(agents, reader, kept_here):
    reader(CLOUD)
    pc = agents()
    pc.ask("one")
    pc.stamp = 2
    pc.ask("two")
    assert pc.images_off == [False, True, False, True]
    assert pc.asked() == [(1, "one"), (3, "two")]


def test_an_agent_without_that_option_gets_no_message(agents, reader, kept_here):
    reader(CLOUD)
    pc = agents(flags=())
    assert pc.end_of(pc.send("one"))["detail"] == unattended.IMAGES_NOT_HELD
    assert pc.asked() == []
    assert pc.images_off == [False]


def test_an_agent_that_does_not_start_that_way_gets_no_message(
    agents, reader, kept_here
):
    reader(CLOUD)
    pc = agents()
    pc.starts = False
    assert pc.end_of(pc.send("one"))["detail"] == unattended.IMAGES_NOT_HELD
    assert pc.asked() == []
    assert pc.images_off == [False, True], "tried once for this message"
    assert pc.procs[0].terminated


def test_what_cannot_be_checked_counts_against_the_reader(
    agents, kept_here, monkeypatch
):
    monkeypatch.setattr(unattended, "why_update", _broken)
    pc = agents()
    assert pc.ask("one") == ("ok", unattended.UPDATE_AGENT)
    assert pc.images_off == [False, True]


def test_a_stop_during_the_restart_leaves_the_message_unasked(
    agents, reader, kept_here, monkeypatch
):
    reader(CLOUD)
    pc = agents()
    replace_child = pc.channel._replace_child

    def stopped_meanwhile(**kwargs):
        pc.channel._current.stopped = True
        return replace_child(**kwargs)

    monkeypatch.setattr(pc.channel, "_replace_child", stopped_meanwhile)
    assert pc.end_of(pc.send("one"))["detail"] == STOPPED_BEFORE_START
    assert pc.asked() == []


@pytest.mark.parametrize("already", [False, True])
def test_the_restarted_agent_is_launched_with_image_reading_off(monkeypatch, already):
    launched = []
    settings = ["--no-vision"] if already else []
    monkeypatch.setattr(bridge, "resolve_agent_argv", lambda: ["gaiacpp", *settings])
    monkeypatch.setattr(bridge, "_gaiacpp_env", dict)
    monkeypatch.setattr(bridge, "_start_model_server", lambda: None)
    monkeypatch.setattr(
        bridge.subprocess, "Popen", lambda argv, **_kwargs: launched.append(argv)
    )
    channel = AgentChannel(on_event=lambda event, turn: None, env={})
    channel._default_spawn()
    channel._images_off = True
    channel._default_spawn()
    assert launched == [["gaiacpp", *settings], ["gaiacpp", "--no-vision"]]
    assert channel._images_off_in_settings is already
