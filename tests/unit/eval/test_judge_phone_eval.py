# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""util/judge_phone_eval.py: intake refusals, the judge request, the scorecard."""

import copy
import importlib.util
import json
from pathlib import Path

import pytest

from gaia.eval.runner import compare_scorecards

REPO_ROOT = Path(__file__).resolve().parents[3]
_spec = importlib.util.spec_from_file_location(
    "judge_phone_eval", REPO_ROOT / "util" / "judge_phone_eval.py"
)
jpe = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(jpe)

TASKS = {
    "version": 1,
    "tasks": [
        {
            "id": "offline_a",
            "category": "chat",
            "turns": [
                {
                    "user_message": "Capital of France?",
                    "expected_answer": "Paris",
                    "success_criteria": "says Paris",
                }
            ],
        },
        {
            "id": "offline_b",
            "category": "multi_turn",
            "trimmed": True,
            "source_scenario": "gaia_core/x",
            "turns": [
                {"user_message": "My word is mango.", "expected_behavior": "acks"},
                {"user_message": "What was my word?", "expected_answer": "mango"},
            ],
        },
    ],
}
GOOD = {d: 9 for d in jpe.DIMENSIONS}
BAD = dict(GOOD, correctness=0)
PERF = {
    "tokens_per_second": 20.0,
    "time_to_first_token": 0.5,
    "input_tokens": 30,
    "output_tokens": 10,
}


@pytest.fixture
def task_set(tmp_path):
    path = tmp_path / "offline_tasks.json"
    path.write_text(json.dumps(TASKS))
    return jpe.load_task_set(path)


def make_export(task_set):
    def turns(task):
        return [
            {
                "user_message": t["user_message"],
                "agent_response": "reply",
                "agent_tools": [],
                "performance": dict(PERF),
            }
            for t in task["turns"]
        ]

    return {
        "format": jpe.FORMAT,
        "run_id": "r1",
        "timestamp": "2026-12-13T00:00:00Z",
        "complete": True,
        "config": {"agent_model": "qwen3.5-2b-q4", "harness": "phone-offline"},
        "task_set": {"version": 1, "sha256": task_set["sha256"]},
        "device": {
            "model": "iPhone17,2",
            "os_version": "26.1",
            "device_class": "iphone16promax",
        },
        "build": {"version": "0.28.0", "number": "38", "commit": "abc123"},
        "engine": {"pins": "tf@dfc9e456", "settings": {"context": 4096}},
        "system_prompt": {"sha256": "f" * 64, "tokens": 120},
        "scenarios": [
            {
                "scenario_id": t["id"],
                "status": "UNJUDGED",
                "elapsed_s": 3.0,
                "turns": turns(t),
                "pauses": [],
                "attempts": [],
            }
            for t in task_set["tasks"]
        ],
    }


class FakeJudge:
    def __init__(self, scores=None):
        self.prompts = []
        self.scores = scores or {}

    def get_completion(self, prompt):
        self.prompts.append(prompt)
        tid = next(t["id"] for t in TASKS["tasks"] if f"id: {t['id']}\n" in prompt)
        n = len(next(t for t in TASKS["tasks"] if t["id"] == tid)["turns"])
        scores = self.scores.get(tid, GOOD)
        body = {
            "turns": [
                {"turn": i, "scores": scores, "reasoning": "ok"} for i in range(n)
            ],
            "status": "PASS",
            "root_cause": None,
            "recommended_fix": None,
        }
        return [type("B", (), {"text": json.dumps(body)})()]


def refusal(export, task_set, **kw):
    with pytest.raises(jpe.IntakeError) as err:
        jpe.validate_export(export, task_set, **kw)
    return str(err.value)


def test_complete_export_is_accepted(task_set):
    jpe.validate_export(make_export(task_set), task_set)


def test_refuses_a_task_with_no_result(task_set):
    export = make_export(task_set)
    export["scenarios"].pop()
    assert "no result for offline_b" in refusal(export, task_set)


def test_refuses_an_unfinished_task_and_incomplete_flag(task_set):
    export = make_export(task_set)
    export["scenarios"][0]["status"] = "RUNNING"
    export["complete"] = False
    msg = refusal(export, task_set)
    assert "offline_a has status 'RUNNING'" in msg and "`complete` is not true" in msg


def test_refuses_a_task_with_missing_turns(task_set):
    export = make_export(task_set)
    export["scenarios"][1]["turns"].pop()
    assert "offline_b has 1 turns, the task has 2" in refusal(export, task_set)


def test_refuses_the_wrong_task_set_sha(task_set):
    export = make_export(task_set)
    export["task_set"]["sha256"] = "0" * 64
    msg = refusal(export, task_set)
    assert "wrong task set" in msg and task_set["sha256"] in msg


@pytest.mark.parametrize(
    "path,needle",
    [
        (("build", "number"), "missing build.number"),
        (("build", "commit"), "missing build.commit"),
        (("engine", "pins"), "missing engine.pins"),
        (("system_prompt", "sha256"), "missing system_prompt.sha256"),
    ],
)
def test_refuses_missing_build_commit_pins_or_prompt(task_set, path, needle):
    export = make_export(task_set)
    export[path[0]].pop(path[1], None)
    assert needle in refusal(export, task_set)


def test_refuses_edited_prompt_text(task_set):
    export = make_export(task_set)
    export["scenarios"][0]["turns"][0]["user_message"] = "other"
    assert "user_message differs" in refusal(export, task_set)


def test_device_class_flag_can_stand_in_for_the_export_field(task_set):
    export = make_export(task_set)
    del export["device"]["device_class"]
    assert "device.device_class" in refusal(export, task_set)
    jpe.validate_export(export, task_set, device_class="iphone16promax")


def test_judge_request_shape(task_set):
    judge = FakeJudge()
    jpe.judge_export(make_export(task_set), task_set, judge, model="claude-opus-5")

    assert len(judge.prompts) == 2
    prompt = judge.prompts[1]
    turn_rubric = (REPO_ROOT / "eval" / "prompts" / "judge_turn.md").read_text()
    scenario_rubric = (REPO_ROOT / "eval" / "prompts" / "judge_scenario.md").read_text()
    assert turn_rubric in prompt and scenario_rubric in prompt
    assert "OFFLINE PHONE EVAL" in prompt
    assert "### Turn 2" in prompt and "What was my word?" in prompt
    assert 'expected_answer: "mango"' in prompt
    assert "agent_response: reply" in prompt


def test_scorecard_shape_and_trimmed_flags(task_set):
    judge = FakeJudge({"offline_b": BAD})
    card = jpe.judge_export(
        make_export(task_set), task_set, judge, model="claude-opus-5"
    )

    by_id = {s["scenario_id"]: s for s in card["scenarios"]}
    assert by_id["offline_a"]["status"] == "PASS"
    assert by_id["offline_b"]["status"] == "FAIL"
    assert by_id["offline_a"]["trimmed"] is False
    assert by_id["offline_b"]["trimmed"] is True
    cfg = card["config"]
    assert cfg["harness"] == "phone-offline"
    assert cfg["device_class"] == "iphone16promax"
    assert cfg["model"] == "claude-opus-5" and cfg["agent_model"] == "qwen3.5-2b-q4"
    assert cfg["build"]["commit"] == "abc123"
    assert cfg["engine"]["pins"] == "tf@dfc9e456"
    assert cfg["system_prompt"] == {"sha256": "f" * 64, "tokens": 120}
    assert cfg["trimmed_scenarios"] == ["offline_b"]
    assert card["summary"]["passed"] == 1 and card["summary"]["failed"] == 1
    assert by_id["offline_a"]["turns"][0]["performance"]["tokens_per_second"] == 20.0


def test_infra_error_is_carried_not_judged(task_set):
    export = make_export(task_set)
    export["scenarios"][0] = {
        "scenario_id": "offline_a",
        "status": "INFRA_ERROR",
        "error": "ContextFull",
        "turns": [],
    }
    judge = FakeJudge()
    card = jpe.judge_export(export, task_set, judge, model="claude-opus-5")
    assert len(judge.prompts) == 1
    assert card["scenarios"][0]["status"] == "INFRA_ERROR"
    assert card["scenarios"][0]["error"] == "ContextFull"


def test_unusable_judge_output_is_errored_not_zero(task_set):
    class Garbage:
        def get_completion(self, prompt):
            return "no json here"

    card = jpe.judge_export(
        make_export(task_set), task_set, Garbage(), model="claude-opus-5"
    )
    assert {s["status"] for s in card["scenarios"]} == {"ERRORED"}


def test_saved_judgments_make_a_rerun_free(task_set, tmp_path):
    export = make_export(task_set)
    first = FakeJudge()
    jpe.judge_export(export, task_set, first, model="m", cache_dir=tmp_path / "j")
    second = FakeJudge()
    jpe.judge_export(
        copy.deepcopy(export), task_set, second, model="m", cache_dir=tmp_path / "j"
    )
    assert len(first.prompts) == 2 and second.prompts == []


def test_scorecard_compare_accepts_same_device_and_refuses_other(task_set, tmp_path):
    a = jpe.judge_export(make_export(task_set), task_set, FakeJudge(), model="m")
    other = make_export(task_set)
    other["device"]["device_class"] = "iphone12"
    b = jpe.judge_export(other, task_set, FakeJudge(), model="m")
    pa, pb, pc = (tmp_path / n for n in ("a.json", "b.json", "c.json"))
    pa.write_text(json.dumps(a))
    pb.write_text(json.dumps(a))
    pc.write_text(json.dumps(b))
    compare_scorecards(pa, pb)
    with pytest.raises(ValueError, match="iphone12"):
        compare_scorecards(pa, pc)


def test_dry_run_refuses_without_engine_and_model_dir(task_set):
    with pytest.raises(SystemExit, match="explicit --engine and --model-dir"):
        jpe.main(["--dry-run", "--task-set", str(task_set["path"])])


def test_dry_run_llama_is_refused_with_the_reason(task_set):
    with pytest.raises(SystemExit, match="No Mac llama.cpp binary"):
        jpe.main(
            [
                "--dry-run",
                "--engine",
                "llama",
                "--model-dir",
                "x",
                "--task-set",
                str(task_set["path"]),
            ]
        )


def test_parse_tensorfold_ask():
    out = (
        "loaded\n>>> hi\n<<< Hello there\n"
        "[rc=0 error= prompt_tokens=12 prefill_s=0.25 (48.0 tok/s) generated=5 "
        "decode=30.50 tok/s context=17 ids_hash=ab forced_call=0]\nids=[1]\n"
    )
    got = jpe.parse_tensorfold_ask(out)
    assert got["reply"] == "Hello there" and got["error"] is None
    assert got["performance"]["output_tokens"] == 5
