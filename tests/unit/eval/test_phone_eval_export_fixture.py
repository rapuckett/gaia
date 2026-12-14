# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""The phone runner's export passes the Mac judge's intake.

tests/fixtures/eval/phone_offline_export.json is written by the phone app's
evalExport.test.ts from a whole run on the fake engine; that test fails when
the runner's output drifts from the file, and this one when the judge would
refuse it.
"""

import copy
import importlib.util
import json
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
FIXTURE = REPO_ROOT / "tests" / "fixtures" / "eval" / "phone_offline_export.json"
_spec = importlib.util.spec_from_file_location(
    "judge_phone_eval_intake", REPO_ROOT / "util" / "judge_phone_eval.py"
)
jpe = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(jpe)

REWRITE = (
    "Rewrite the fixture from src/gaia/apps/mobile with "
    "GAIA_WRITE_PHONE_EVAL_FIXTURE=1 npx jest src/features/offline/eval/evalExport.test.ts"
)


@pytest.fixture(name="export")
def _export():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


@pytest.fixture(name="task_set")
def _task_set():
    return jpe.load_task_set(jpe.DEFAULT_TASK_SET)


def test_runner_export_passes_intake(export, task_set):
    try:
        jpe.validate_export(export, task_set)
    except jpe.IntakeError as e:
        pytest.fail(f"{e}\n{REWRITE}")


def test_runner_export_names_every_task_and_one_infra_error(export, task_set):
    ids = [s["scenario_id"] for s in export["scenarios"]]
    assert ids == [t["id"] for t in task_set["tasks"]]
    infra = [s for s in export["scenarios"] if s["status"] == "INFRA_ERROR"]
    assert [s["error"] for s in infra] == ["ContextFull"]


def test_intake_refuses_the_export_once_a_task_is_missing(export, task_set):
    partial = copy.deepcopy(export)
    partial["complete"] = False
    dropped = partial["scenarios"].pop()["scenario_id"]
    with pytest.raises(jpe.IntakeError, match=f"no result for {dropped}"):
        jpe.validate_export(partial, task_set)
