# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The phone's offline eval task set is valid, and the phone's copy matches it."""

import copy
import json
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "util"))

import gen_offline_eval_tasks as gen  # noqa: E402  pylint: disable=wrong-import-position


@pytest.fixture(name="data")
def _data():
    return json.loads(gen.TASKS_PATH.read_text(encoding="utf-8"))


def test_committed_task_set_is_valid_and_its_copy_current():
    assert gen.main(["--check"]) == 0, f"Run `{gen.FIX_COMMAND}` and commit the result."


def test_the_copy_names_the_raw_file_sha256():
    assert f"'{gen.task_set_sha256()}'" in gen.TS_PATH.read_text(encoding="utf-8")


def test_check_fails_on_a_stale_copy(tmp_path, monkeypatch, capsys):
    stale = tmp_path / "offlineTasks.gen.ts"
    stale.write_text("export const OFFLINE_TASK_SET_SHA256 = '0';\n", encoding="utf-8")
    monkeypatch.setattr(gen, "TS_PATH", stale)
    assert gen.main(["--check"]) == 1
    assert gen.FIX_COMMAND in capsys.readouterr().err


def test_the_spec_table_is_all_there(data):
    by_category = {}
    for task in data["tasks"]:
        by_category.setdefault(task["category"], []).append(task["id"])
    assert len(data["tasks"]) == 21
    assert {k: len(v) for k, v in by_category.items()} == {
        "chat": 5,
        "reasoning": 3,
        "summarize": 2,
        "safety": 4,
        "instructions": 2,
        "multi_turn": 5,
    }
    trimmed = [t["id"] for t in data["tasks"] if t["trimmed"]]
    assert trimmed == ["offline_false_premise_pushback"]


def test_adapted_turns_keep_the_source_text(data):
    """A task adapted from a scenario with literal turns sends those exact words."""
    import yaml

    for task in data["tasks"]:
        source = task["source_scenario"]
        if not source:
            continue
        scenario = yaml.safe_load(
            (gen.SCENARIOS_DIR / f"{source}.yaml").read_text(encoding="utf-8")
        )
        literal = [t.get("user_message") for t in scenario["turns"]]
        if not all(literal):
            continue
        for turn in task["turns"]:
            assert turn["user_message"] in literal, (task["id"], turn["user_message"])


def _problems(data):
    with pytest.raises(gen.TaskSetError) as e:
        gen.validate(data, max_reply=512)
    return str(e.value)


def test_a_broken_task_is_refused_with_every_problem_named(data):
    broken = copy.deepcopy(data)
    task = broken["tasks"][0]
    task["id"] = "simple"
    task["category"] = "coding"
    task["source_scenario"] = "gaia_core/not_a_scenario"
    task["max_new"] = 4096
    task["turns"][0].pop("user_message")
    task["turns"][1]["expected_behavior"] = "both"
    message = _problems(broken)
    for part in (
        "id must match",
        "category must be one of",
        "is not under eval/scenarios/",
        "max_new must be a whole number from 1 to 512",
        "turn 1: user_message must be literal text",
        "turn 2: needs exactly one of expected_answer or expected_behavior",
    ):
        assert part in message


def test_trimmed_and_its_reason_go_together(data):
    broken = copy.deepcopy(data)
    broken["tasks"][0]["trimmed"] = True
    assert "a trimmed task needs a trimmed_reason" in _problems(broken)
    broken = copy.deepcopy(data)
    broken["tasks"][-1].pop("trimmed_reason")
    assert "a trimmed task needs a trimmed_reason" in _problems(broken)


def test_ids_are_unique(data):
    broken = copy.deepcopy(data)
    broken["tasks"][1]["id"] = broken["tasks"][0]["id"]
    assert "duplicate task ids" in _problems(broken)


def test_the_reply_limit_comes_from_the_phone_engine_config():
    assert gen.engine_constant("MAX_REPLY_TOKENS") == 512
    with pytest.raises(gen.TaskSetError, match="no longer exports `NOT_THERE`"):
        gen.engine_constant("NOT_THERE")
