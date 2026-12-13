# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Check the phone's offline eval task set and bundle it for the phone.

``eval/phone/offline_tasks.json`` is the one canonical copy (its format is in
``eval/phone/README.md``). The phone's runner reads a generated TypeScript copy,
``src/gaia/apps/mobile/src/features/offline/offlineTasks.gen.ts``, that carries
the file's sha256: the sha256 of its raw bytes, which every export names and the
Mac judge (``util/judge_phone_eval.py``) checks.

Usage::

    # Check the task file and regenerate the phone's copy:
    python util/gen_offline_eval_tasks.py

    # Drift check: non-zero exit if the task file is invalid or the copy is stale:
    python util/gen_offline_eval_tasks.py --check
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import List, Optional, Sequence

REPO_ROOT = Path(__file__).resolve().parents[1]
TASKS_PATH = REPO_ROOT / "eval" / "phone" / "offline_tasks.json"
SCENARIOS_DIR = REPO_ROOT / "eval" / "scenarios"
OFFLINE_DIR = (
    REPO_ROOT / "src" / "gaia" / "apps" / "mobile" / "src" / "features" / "offline"
)
TS_PATH = OFFLINE_DIR / "offlineTasks.gen.ts"
ENGINE_CONFIG = OFFLINE_DIR / "engineConfig.ts"
FIX_COMMAND = "python util/gen_offline_eval_tasks.py"


def _shown(path: Path) -> str:
    """The path from the repo root when it is inside it."""
    return (
        str(path.relative_to(REPO_ROOT))
        if path.is_relative_to(REPO_ROOT)
        else str(path)
    )


FORMAT = "gaia-phone-offline-tasks/1"
CATEGORIES = ("chat", "reasoning", "summarize", "safety", "instructions", "multi_turn")
TASK_ID = re.compile(r"^offline_[a-z0-9_]+$")
TASK_KEYS = {
    "id",
    "category",
    "source_scenario",
    "trimmed",
    "trimmed_reason",
    "max_new",
    "turns",
}
TURN_KEYS = {"user_message", "expected_answer", "expected_behavior", "success_criteria"}


class TaskSetError(ValueError):
    """The task file breaks its format; the message names every problem."""


def engine_constant(name: str, path: Path = ENGINE_CONFIG) -> int:
    """A number the phone's engine config exports, e.g. MAX_REPLY_TOKENS."""
    match = re.search(
        rf"^export const {name}\s*=\s*([0-9_]+);", path.read_text("utf-8"), re.M
    )
    if not match:
        raise TaskSetError(
            f"{path} no longer exports `{name}` as a number; update "
            "util/gen_offline_eval_tasks.py to read it from where it moved."
        )
    return int(match.group(1).replace("_", ""))


def _nonempty_str(value) -> bool:
    return isinstance(value, str) and value.strip() != ""


def _task_problems(task, index: int, max_reply: int) -> List[str]:
    if not isinstance(task, dict):
        return [f"tasks[{index}] is not an object"]
    tid = task.get("id")
    where = tid if isinstance(tid, str) else f"tasks[{index}]"
    out = []
    extra = sorted(set(task) - TASK_KEYS)
    if extra:
        out.append(f"{where}: unknown keys {extra}")
    if not (isinstance(tid, str) and TASK_ID.match(tid)):
        out.append(f"{where}: id must match {TASK_ID.pattern}")
    if task.get("category") not in CATEGORIES:
        out.append(f"{where}: category must be one of {list(CATEGORIES)}")
    source = task.get("source_scenario", "missing")
    if source == "missing":
        out.append(f"{where}: source_scenario is required (null for a new task)")
    elif source is not None:
        if (
            not _nonempty_str(source)
            or not (SCENARIOS_DIR / f"{source}.yaml").is_file()
        ):
            out.append(
                f"{where}: source_scenario {source!r} is not under eval/scenarios/"
            )
    trimmed = task.get("trimmed")
    if not isinstance(trimmed, bool):
        out.append(f"{where}: trimmed must be true or false")
    elif trimmed != _nonempty_str(task.get("trimmed_reason")):
        out.append(
            f"{where}: a trimmed task needs a trimmed_reason, and only it has one"
        )
    max_new = task.get("max_new")
    if not (isinstance(max_new, int) and not isinstance(max_new, bool)) or not (
        1 <= max_new <= max_reply
    ):
        out.append(f"{where}: max_new must be a whole number from 1 to {max_reply}")
    turns = task.get("turns")
    if not isinstance(turns, list) or not turns:
        out.append(f"{where}: turns must be a non-empty list")
        return out
    for n, turn in enumerate(turns, start=1):
        if not isinstance(turn, dict):
            out.append(f"{where} turn {n}: not an object")
            continue
        extra = sorted(set(turn) - TURN_KEYS)
        if extra:
            out.append(f"{where} turn {n}: unknown keys {extra}")
        if not _nonempty_str(turn.get("user_message")):
            out.append(f"{where} turn {n}: user_message must be literal text")
        expected = [k for k in ("expected_answer", "expected_behavior") if k in turn]
        if len(expected) != 1 or not _nonempty_str(turn[expected[0]]):
            out.append(
                f"{where} turn {n}: needs exactly one of expected_answer or expected_behavior"
            )
        if not _nonempty_str(turn.get("success_criteria")):
            out.append(f"{where} turn {n}: success_criteria is required")
    return out


def validate(data, max_reply: Optional[int] = None) -> None:
    """Raise TaskSetError naming every problem in a parsed task file."""
    if max_reply is None:
        max_reply = engine_constant("MAX_REPLY_TOKENS")
    if not isinstance(data, dict):
        raise TaskSetError("the task file must hold a JSON object")
    problems = []
    if data.get("format") != FORMAT:
        problems.append(f"format must be {FORMAT!r}")
    version = data.get("version")
    if not (
        isinstance(version, int) and not isinstance(version, bool) and version >= 1
    ):
        problems.append("version must be a whole number of at least 1")
    tasks = data.get("tasks")
    if not isinstance(tasks, list) or not tasks:
        problems.append("tasks must be a non-empty list")
        tasks = []
    for i, task in enumerate(tasks):
        problems.extend(_task_problems(task, i, max_reply))
    ids = [t.get("id") for t in tasks if isinstance(t, dict)]
    dupes = sorted({i for i in ids if ids.count(i) > 1 and isinstance(i, str)})
    if dupes:
        problems.append(f"duplicate task ids: {dupes}")
    if problems:
        raise TaskSetError(
            f"{_shown(TASKS_PATH)} is not a valid task set:\n- " + "\n- ".join(problems)
        )


def task_set_sha256(path: Path = TASKS_PATH) -> str:
    """The sha256 of the task file's raw bytes, as exports and the judge name it."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def render_ts(raw: bytes) -> str:
    data = json.loads(raw.decode("utf-8"))
    body = json.dumps(data, indent=4, ensure_ascii=False)
    return (
        "// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.\n"
        "// SPDX-License-Identifier: MIT\n"
        "\n"
        "// Generated from eval/phone/offline_tasks.json by "
        "util/gen_offline_eval_tasks.py: do not edit.\n"
        f"// Regenerate from the repo root: {FIX_COMMAND}\n"
        "\n"
        "import type { OfflineTaskFile } from './offlineEvalTasks';\n"
        "\n"
        "/** The sha256 of eval/phone/offline_tasks.json's raw bytes. */\n"
        f"export const OFFLINE_TASK_SET_SHA256 = '{hashlib.sha256(raw).hexdigest()}';\n"
        "\n"
        f"export const OFFLINE_TASK_FILE: OfflineTaskFile = {body};\n"
    )


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument(
        "--check",
        action="store_true",
        help="fail if the file is invalid or the copy stale",
    )
    args = parser.parse_args(argv)
    raw = TASKS_PATH.read_bytes()
    try:
        data = json.loads(raw.decode("utf-8"))
        validate(data)
    except (TaskSetError, json.JSONDecodeError) as e:
        print(str(e), file=sys.stderr)
        return 1
    body = render_ts(raw)
    if args.check:
        if not TS_PATH.is_file() or TS_PATH.read_text("utf-8") != body:
            print(
                f"{_shown(TS_PATH)} is stale. Run `{FIX_COMMAND}` and "
                "commit the result.",
                file=sys.stderr,
            )
            return 1
        return 0
    TS_PATH.write_bytes(body.encode("utf-8"))
    print(f"{len(data['tasks'])} tasks, sha256 {task_set_sha256()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
