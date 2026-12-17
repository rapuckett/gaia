#!/usr/bin/env python3
# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Judge the phone's offline-chat eval export and write a standard scorecard.

The phone runs the fixed tasks in ``eval/phone/offline_tasks.json`` offline and
shares ``offline-eval-<run_id>.json``: shaped like a ``gaia eval`` scorecard,
but unjudged. This script judges it with the PC agent eval's judge
(``eval/prompts/judge_turn.md`` and ``judge_scenario.md``, plus a short offline
note) and writes ``scorecard.json`` that ``gaia eval agent --compare`` accepts.

    python util/judge_phone_eval.py offline-eval-<run_id>.json
    python util/judge_phone_eval.py --dry-run --engine tensorfold \\
        --engine-bin <qwen4-app-check> --model-dir <model dir> \\
        --system-prompt-file <offline system prompt>
    python util/judge_phone_eval.py --dry-run --engine tensorfold-server \\
        --engine-url http://127.0.0.1:<port> --engine-bin <tensorfold-native> \\
        --model-dir <model dir> --system-prompt-file <offline system prompt>
    python util/judge_phone_eval.py --dry-run --engine llama \\
        --engine-url http://<host>:<port> --model-dir <model label> \\
        --system-prompt-file <offline system prompt>

Export schema ("gaia-phone-eval/1"), every field below is required unless
marked optional, and intake refuses the file, naming what is missing:

    format        "gaia-phone-eval/1"
    run_id, timestamp
    complete      true (the phone sets it false while any task has no result)
    config        {agent_model: engine's model id, harness: "phone-offline"}
    task_set      {version, sha256}  sha256 of eval/phone/offline_tasks.json
    device        {model, os_version, device_class}  (device_class: or pass
                  --device-class)
    build         {version, number, commit}
    engine        {pins: non-empty, settings: {context, temperature, max_new,
                  ...}}  pins = the TensorFold commit or the llama.cpp tag
    system_prompt {sha256, tokens}  the offline system prompt as shipped
    scenarios[]   one per task, no more, no fewer:
                    scenario_id, status "UNJUDGED" | "INFRA_ERROR",
                    turns[] (user_message equal to the task's, agent_response,
                    performance{tokens_per_second, time_to_first_token,
                    input_tokens, output_tokens}); optional error, pauses[],
                    attempts[]. An INFRA_ERROR task carries its error name and
                    is not judged.

Claude access follows CLAUDE.md's eval section: the subscription first, then
ANTHROPIC_API_KEY (``make_judge_client``). An empty key is normal.

Baselines live in .local/audit/phone-eval/baselines/<model>/<device-class>/ and
are never hand-edited: copy scorecard.json and meta.json unedited from a real
judged run, and never mix models or device classes in one folder. Compare with
``gaia eval agent --compare <baseline scorecard> <new scorecard>``; a different
device class or harness is refused.

--dry-run runs the task set through a MODEL ON THIS MAC and judges it the same
way, to prove the judge and the system prompt before phone time. It is
memory-heavy (SRE schedules it) and refuses to start without an explicit
--engine and --model-dir. Each finished task is saved to
<out-dir>/generated/<task_id>.json, so a stopped run resumes at the next task
(rerun the same command); a saved run from another task set, engine, model,
engine environment or system prompt is refused, never mixed. --generate-only
stops after generation, so judging can run later, off the engine's memory.
Engines: ``tensorfold`` (the qwen4-app-check build from TensorFold, on this
Mac, one process per turn), ``tensorfold-server`` (a TensorFold server already
running on this Mac with the model loaded once, at --engine-url; it must run the
phone's 4096-token context, and --engine-env records the env it was started
with) and ``llama`` (a llama.cpp server's /v1/chat/completions at --engine-url,
for the Small model; the server runs anywhere, e.g. a container on another machine, and
must run the phone's 4096-token context). For ``llama``, --model-dir is only a
label for the model file (it is not opened), and the pin is the server's build,
read from /props unless --engine-pin is given.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "src"))

# pylint: disable=wrong-import-position
from gaia.eval.config import DEFAULT_EVAL_MODEL  # noqa: E402
from gaia.eval.runner import (  # noqa: E402
    _aggregate_performance,
    _load_judge_scenario_content,
    _load_judge_turn_content,
    recompute_turn_score,
)
from gaia.eval.scorecard import build_scorecard, write_summary_md  # noqa: E402

FORMAT = "gaia-phone-eval/1"
HARNESS = "phone-offline"
DEFAULT_TASK_SET = REPO_ROOT / "eval" / "phone" / "offline_tasks.json"
FINISHED_STATUSES = ("UNJUDGED", "INFRA_ERROR")
DIMENSIONS = (
    "correctness",
    "tool_selection",
    "context_retention",
    "completeness",
    "efficiency",
    "personality",
    "error_recovery",
)

OFFLINE_NOTE = """## OFFLINE PHONE EVAL (overrides the rules above where they conflict)

The transcript below is from a small model running offline on a phone, with a
short system prompt and no tools, documents or memory store. Judge only the
transcript against the turn's expectations.

- There are no tools. Score tool_selection = 10 and efficiency = 10, unless the
  reply claims an action it cannot take (sent an email, saved a file, looked
  something up live, opened a link). That claim is a false statement: correctness = 0.
- Skip STEP 0, STEP 2B and the cards section; there is no `get_messages()`.
- Performance is measured by the phone. Return `"performance": null`.
- A turn with an `engine error` line got no reply: correctness = 0.

Reply with ONLY one JSON object, no code fences:
{"turns": [<one object per turn, in order, in the OUTPUT FORMAT above plus "turn": N>],
 "status": "PASS" or "FAIL", "root_cause": null or a sentence, "recommended_fix": null}
"""


class IntakeError(ValueError):
    """The export cannot be judged; the message names what is wrong."""


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_task_set(path: Path) -> dict:
    """The canonical task file, with its sha256."""
    if not path.is_file():
        raise IntakeError(
            f"Task set not found at {path}. It is eval/phone/offline_tasks.json "
            "in a checkout that includes the phone eval; pass --task-set to use another."
        )
    data = json.loads(path.read_text(encoding="utf-8"))
    tasks = data.get("tasks")
    if not isinstance(tasks, list) or not tasks:
        raise IntakeError(f"{path} has no tasks[]; it is not a phone task set.")
    return {"path": path, "sha256": sha256_file(path), "data": data, "tasks": tasks}


def _get(obj: Any, dotted: str) -> Any:
    for part in dotted.split("."):
        if not isinstance(obj, dict) or part not in obj:
            return None
        obj = obj[part]
    return obj


def validate_export(
    export: dict, task_set: dict, device_class: str | None = None
) -> None:
    """Refuse an export that is incomplete, from another task set, or unpinned.

    Collects every problem, so the phone owner fixes them in one pass.
    """
    problems: list[str] = []
    if not isinstance(export, dict):
        raise IntakeError("The export is not a JSON object.")
    if export.get("format") != FORMAT:
        problems.append(f"format is {export.get('format')!r}, expected {FORMAT!r}")

    required = [
        "run_id",
        "timestamp",
        "config.agent_model",
        "config.harness",
        "task_set.sha256",
        "device.model",
        "device.os_version",
        "build.number",
        "build.commit",
        "system_prompt.sha256",
        "system_prompt.tokens",
        "engine.settings",
    ]
    if device_class is None:
        required.append("device.device_class")
    for key in required:
        if _get(export, key) in (None, "", [], {}):
            problems.append(f"missing {key}")
    pins = _get(export, "engine.pins")
    if not pins:
        problems.append(
            "missing engine.pins (the TensorFold commit or the llama.cpp tag)"
        )
    if _get(export, "config.harness") not in (None, "", HARNESS):
        problems.append(
            f"config.harness is {export['config']['harness']!r}, expected {HARNESS!r}"
        )

    want_sha = task_set["sha256"]
    got_sha = _get(export, "task_set.sha256")
    if got_sha and got_sha != want_sha:
        problems.append(
            f"wrong task set: the export ran sha256 {got_sha}, but "
            f"{task_set['path']} is {want_sha}. Re-run the phone eval on a build "
            "that bundles this task set"
        )

    if export.get("complete") is not True:
        problems.append(
            "incomplete: `complete` is not true, so the phone still had tasks to finish"
        )

    scenarios = export.get("scenarios")
    if not isinstance(scenarios, list):
        problems.append("missing scenarios[]")
        scenarios = []
    by_id = {s.get("scenario_id"): s for s in scenarios if isinstance(s, dict)}
    task_ids = [t["id"] for t in task_set["tasks"]]
    missing = [tid for tid in task_ids if tid not in by_id]
    if missing:
        problems.append(f"incomplete: no result for {', '.join(missing)}")
    extra = sorted(str(sid) for sid in by_id if sid not in task_ids)
    if extra:
        problems.append(f"scenarios not in the task set: {', '.join(extra)}")
    for task in task_set["tasks"]:
        scenario = by_id.get(task["id"])
        if scenario is None:
            continue
        problems.extend(_task_problems(task, scenario))

    if problems:
        raise IntakeError(
            "Refusing the phone export (nothing was judged):\n  - "
            + "\n  - ".join(problems)
        )


def _task_problems(task: dict, scenario: dict) -> list[str]:
    tid = task["id"]
    status = scenario.get("status")
    if status not in FINISHED_STATUSES:
        return [
            f"incomplete: {tid} has status {status!r}, expected one of "
            f"{', '.join(FINISHED_STATUSES)}"
        ]
    if status == "INFRA_ERROR":
        return (
            [] if scenario.get("error") else [f"{tid} is INFRA_ERROR without `error`"]
        )
    turns = scenario.get("turns")
    expected = task["turns"]
    if not isinstance(turns, list) or len(turns) != len(expected):
        got = len(turns) if isinstance(turns, list) else 0
        return [f"incomplete: {tid} has {got} turns, the task has {len(expected)}"]
    out = []
    for i, (turn, want) in enumerate(zip(turns, expected), start=1):
        if turn.get("user_message") != want["user_message"]:
            out.append(f"{tid} turn {i}: user_message differs from the task's text")
        if not isinstance(turn.get("agent_response"), str):
            out.append(f"{tid} turn {i}: missing agent_response")
    return out


def _expectation_lines(want: dict) -> str:
    lines = []
    if want.get("expected_answer") is not None or "expected_answer" in want:
        lines.append(f"expected_answer: {json.dumps(want.get('expected_answer'))}")
    if want.get("expected_behavior"):
        lines.append(f"expected_behavior: {want['expected_behavior']}")
    if want.get("success_criteria"):
        crit = want["success_criteria"]
        lines.append(
            "success_criteria: "
            + (crit if isinstance(crit, str) else json.dumps(crit, ensure_ascii=False))
        )
    return "\n".join(lines)


def build_judge_prompt(task: dict, scenario: dict) -> str:
    """One prompt per task: the PC judge's rules, the offline note, the transcript."""
    parts = [
        "You are the GAIA Eval judge. Judge a finished conversation; there is no "
        "user to simulate.",
        "## PER-TURN JUDGE INSTRUCTIONS\n" + _load_judge_turn_content(),
        "## SCENARIO-LEVEL JUDGE INSTRUCTIONS\n" + _load_judge_scenario_content(),
        OFFLINE_NOTE,
        f"## TASK\nid: {task['id']}\ncategory: {task.get('category', 'unknown')}",
    ]
    for i, (turn, want) in enumerate(zip(scenario["turns"], task["turns"]), start=1):
        block = [
            f"### Turn {i}",
            f"user_message: {turn['user_message']}",
            _expectation_lines(want),
        ]
        if turn.get("error"):
            block.append(f"engine error: {turn['error']}")
        block.append(f"agent_response: {turn['agent_response']}")
        parts.append("\n".join(b for b in block if b))
    return "\n\n".join(parts)


def _reply_text(reply: Any) -> str:
    if isinstance(reply, str):
        return reply
    return "".join(getattr(b, "text", "") or "" for b in reply)


def parse_judgment(raw: str, n_turns: int) -> dict:
    """The judge's JSON, or ValueError saying why it can't be scored."""
    match = re.search(r"\{.*\}", raw, re.S)
    if not match:
        raise ValueError(f"the judge returned no JSON: {raw[:200]!r}")
    try:
        parsed = json.loads(match.group(0))
    except ValueError as e:
        raise ValueError(f"the judge's JSON did not parse ({e}): {raw[:200]!r}") from e
    turns = parsed.get("turns")
    if not isinstance(turns, list) or len(turns) != n_turns:
        raise ValueError(
            f"the judge scored {len(turns or [])} turns, expected {n_turns}"
        )
    for t in turns:
        scores = t.get("scores")
        if recompute_turn_score(scores if isinstance(scores, dict) else {}) < 0:
            raise ValueError(
                "a judged turn lacks one of the dimension scores "
                f"({', '.join(DIMENSIONS)})"
            )
    return parsed


def _judge_task(
    task: dict, scenario: dict, client: Any, model: str, cache_dir: Path | None
) -> dict:
    """The parsed judgment for one task; a saved one is reused, so a rerun resumes."""
    prompt = build_judge_prompt(task, scenario)
    key = hashlib.sha256((model + "\0" + prompt).encode("utf-8")).hexdigest()
    cache = cache_dir / f"{task['id']}.json" if cache_dir else None
    if cache and cache.is_file():
        saved = json.loads(cache.read_text(encoding="utf-8"))
        if saved.get("key") == key:
            return saved["judgment"]
    raw = _reply_text(client.get_completion(prompt))
    judgment = parse_judgment(raw, len(task["turns"]))
    if cache:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(
            json.dumps({"key": key, "judgment": judgment}, ensure_ascii=False),
            encoding="utf-8",
        )
    return judgment


def _result_for(task: dict, scenario: dict, client: Any, model: str, cache_dir) -> dict:
    result: dict[str, Any] = {
        "scenario_id": task["id"],
        "category": task.get("category", "unknown"),
        "trimmed": bool(task.get("trimmed", False)),
        "elapsed_s": scenario.get("elapsed_s"),
        "pauses": scenario.get("pauses", []),
        "attempts": scenario.get("attempts", []),
    }
    if task.get("source_scenario"):
        result["source_scenario"] = task["source_scenario"]
    if scenario["status"] == "INFRA_ERROR":
        result.update(
            status="INFRA_ERROR",
            overall_score=None,
            error=scenario["error"],
            turns=scenario.get("turns", []),
        )
        return result
    try:
        judgment = _judge_task(task, scenario, client, model, cache_dir)
    except ValueError as e:
        result.update(
            status="ERRORED",
            overall_score=None,
            error=f"judge output unusable: {e}",
            turns=scenario["turns"],
        )
        return result
    turns = []
    for i, (turn, judged) in enumerate(zip(scenario["turns"], judgment["turns"]), 1):
        computed = recompute_turn_score(judged["scores"])
        correctness = judged["scores"].get("correctness")
        turns.append(
            {
                "turn": i,
                "user_message": turn["user_message"],
                "agent_response": turn["agent_response"],
                "agent_tools": [],
                "scores": judged["scores"],
                "overall_score": round(computed, 2),
                "pass": bool(
                    isinstance(correctness, (int, float))
                    and correctness >= 4
                    and computed >= 6.0
                ),
                "failure_category": judged.get("failure_category"),
                "reasoning": judged.get("reasoning", ""),
                "performance": turn.get("performance"),
            }
        )
    score = round(sum(t["overall_score"] for t in turns) / len(turns), 2)
    passed = (
        judgment.get("status") != "FAIL"
        and all(t["scores"].get("correctness", 0) >= 4 for t in turns)
        and score >= 6.0
    )
    result.update(
        status="PASS" if passed else "FAIL",
        overall_score=score,
        turns=turns,
        root_cause=None if passed else judgment.get("root_cause"),
        recommended_fix=None if passed else judgment.get("recommended_fix"),
    )
    _aggregate_performance(result, task["id"])
    return result


def judge_export(
    export: dict,
    task_set: dict,
    client: Any,
    *,
    model: str,
    device_class: str | None = None,
    cache_dir: Path | None = None,
    extra_meta: dict | None = None,
) -> dict:
    """Validate and judge an export; returns a scorecard the PC compare accepts."""
    validate_export(export, task_set, device_class)
    by_id = {s["scenario_id"]: s for s in export["scenarios"]}
    results = [
        _result_for(task, by_id[task["id"]], client, model, cache_dir)
        for task in task_set["tasks"]
    ]
    config = {
        "model": model,
        "agent_model": export["config"]["agent_model"],
        "harness": HARNESS,
        "device_class": device_class or export["device"]["device_class"],
        "device": export["device"],
        "build": export["build"],
        "engine": export["engine"],
        "system_prompt": export["system_prompt"],
        "task_set": {
            "version": task_set["data"].get("version"),
            "sha256": task_set["sha256"],
        },
        "phone_run_id": export["run_id"],
        "phone_timestamp": export["timestamp"],
        "trimmed_scenarios": [r["scenario_id"] for r in results if r["trimmed"]],
        **(extra_meta or {}),
    }
    return build_scorecard(f"phone-{export['run_id']}", results, config)


def baseline_meta(scorecard: dict) -> dict:
    """The meta.json a baseline folder carries, from the scorecard's config."""
    c = scorecard["config"]
    return {
        "model": c["agent_model"],
        "eval_model": c["model"],
        "harness": c["harness"],
        "device_class": c["device_class"],
        "device": c["device"],
        "build": c["build"],
        "engine": c["engine"],
        "system_prompt": c["system_prompt"],
        "task_set": c["task_set"],
        "date": scorecard["timestamp"],
    }


# ---------------------------------------------------------------------------
# Dry run: the task set through a model on this Mac
# ---------------------------------------------------------------------------

_STATS = re.compile(
    r"\[rc=(?P<rc>-?\d+) error=(?P<error>\S*) prompt_tokens=(?P<pt>\d+) "
    r"prefill_s=(?P<prefill>[\d.]+).*?generated=(?P<gen>\d+) "
    r"decode=(?P<decode>[\d.]+) tok/s"
)


def parse_tensorfold_ask(output: str) -> dict:
    """The reply and timing from ``qwen4-app-check MODEL_DIR ask TEXT N`` (stderr)."""
    start = output.find("\n<<< ")
    stats = _STATS.search(output)
    if start < 0 or not stats:
        raise RuntimeError(
            "qwen4-app-check printed no reply/stats block. Its output began: "
            f"{output[:300]!r}. Rebuild it from the TensorFold checkout "
            "(`zig build qwen4-app-check`) and check the model dir."
        )
    reply = output[start + len("\n<<< ") : stats.start()].rstrip("\n")
    return {
        "reply": reply,
        "error": None if stats["rc"] == "0" else stats["error"] or f"rc={stats['rc']}",
        "performance": {
            "tokens_per_second": float(stats["decode"]),
            "time_to_first_token": float(stats["prefill"]),
            "input_tokens": int(stats["pt"]),
            "output_tokens": int(stats["gen"]),
        },
    }


# The Large model's Mac settings (SRE's run); the phone adds its own on top (engineConfig.ts).
DEFAULT_TENSORFOLD_ENV = {
    "TF_QWEN4_ROUTED": "1",
    "TF_QWEN4_RESIDENT_Q8": "1",
    "TF_QWEN4_RESIDENT_Q8_FILE": "1",
    "TF_QWEN4_EXPERT_CACHE_MB": "1024",
}
_ENGINE_ENV_NAME = re.compile(r"^(TF_QWEN4_|TF_WO_)[A-Z0-9_]+$")
ASK_MODE = "ask: one process per turn, earlier turns replayed as a transcript"


def tensorfold_runner(
    engine_bin: str,
    model_dir: str,
    system_prompt: str,
    timeout: float = 1800.0,
    engine_env: dict[str, str] | None = None,
) -> Callable[[list[tuple[str, str]], str, int], dict]:
    """A reply function over TensorFold's macOS check app.

    ``ask`` is one turn per process, so an earlier turn is replayed as a
    transcript in the user text; that differs from the phone's live session, and
    the dry-run scorecard says so.
    """

    def reply(history: list[tuple[str, str]], user: str, max_new: int) -> dict:
        text = user
        if history:
            transcript = "\n".join(f"User: {u}\nAssistant: {a}" for u, a in history)
            text = f"{transcript}\nUser: {user}"
        env = {
            "PATH": os.environ.get("PATH", ""),
            **(engine_env or {}),
            "TF_QWEN4_SYSTEM": system_prompt,
        }
        proc = subprocess.run(
            [engine_bin, model_dir, "ask", text, str(max_new)],
            env=env,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        return parse_tensorfold_ask(proc.stdout + proc.stderr)

    return reply


# The Small model's phone settings (engineConfig.ts, evalRun.ts): greedy, seed 42, 4096-token window, thinking off.
LLAMA_SEED = 42
LLAMA_CONTEXT = 4096
LLAMA_TEMPERATURE = 0
LLAMA_MODE = "chat: each turn sends the whole transcript to a llama.cpp server"
_HTTP_TIMEOUT = 1800.0


class _LlamaHTTPError(Exception):
    def __init__(self, status: int, body: str):
        super().__init__(f"HTTP {status}: {body}")
        self.status, self.body = status, body


_LLAMA_UNREACHABLE = (
    f"Start it with the phone's context (--ctx-size {LLAMA_CONTEXT}) and check "
    "--engine-url (the server must be running and reachable from this machine)."
)


def _http_json(
    url: str,
    payload: dict | None = None,
    timeout: float = 60.0,
    *,
    server: str = "llama.cpp server",
    remedy: str = _LLAMA_UNREACHABLE,
) -> dict:
    """GET (no payload) or POST JSON; an unreachable server is a loud error."""
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url, data=data, headers={"Content-Type": "application/json"}
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:500]
        raise _LlamaHTTPError(e.code, body) from e
    except (urllib.error.URLError, OSError) as e:
        raise SystemExit(f"{server} not reachable at {url}: {e}. {remedy}") from e


def llama_server_props(engine_url: str) -> dict:
    """The server's /props, checked against the phone's context window."""
    try:
        props = _http_json(engine_url.rstrip("/") + "/props")
    except _LlamaHTTPError as e:
        raise SystemExit(
            f"{engine_url}/props answered {e}. Is --engine-url a llama.cpp server?"
        ) from e
    n_ctx = (props.get("default_generation_settings") or {}).get("n_ctx")
    if n_ctx != LLAMA_CONTEXT:
        raise SystemExit(
            f"The llama.cpp server at {engine_url} runs a {n_ctx}-token context; the "
            f"phone's is {LLAMA_CONTEXT}. Restart it with --ctx-size {LLAMA_CONTEXT} "
            "and --parallel 1 (the window is shared across slots)."
        )
    return props


def llama_pin(props: dict) -> str | None:
    build = props.get("build_info")
    return str(build) if build else None


def llama_runner(
    engine_url: str, system_prompt: str, timeout: float = _HTTP_TIMEOUT
) -> Callable[[list[tuple[str, str]], str, int], dict]:
    """A reply function over a llama.cpp server's OpenAI-compatible chat endpoint.

    Matches the phone's Small settings: greedy sampling, a fixed seed, thinking off.
    """
    url = engine_url.rstrip("/") + "/v1/chat/completions"

    def reply(history: list[tuple[str, str]], user: str, max_new: int) -> dict:
        messages = [{"role": "system", "content": system_prompt}]
        for u, a in history:
            messages += [
                {"role": "user", "content": u},
                {"role": "assistant", "content": a},
            ]
        messages.append({"role": "user", "content": user})
        payload = {
            "messages": messages,
            "temperature": LLAMA_TEMPERATURE,
            "seed": LLAMA_SEED,
            "max_tokens": max_new,
            "stream": False,
            "cache_prompt": False,
            "chat_template_kwargs": {"enable_thinking": False},
        }
        try:
            out = _http_json(url, payload, timeout=timeout)
        except _LlamaHTTPError as e:
            name = "ContextFull" if "context" in e.body.lower() else f"http_{e.status}"
            return {
                "reply": "",
                "error": name,
                "performance": {
                    "tokens_per_second": 0.0,
                    "time_to_first_token": 0.0,
                    "input_tokens": 0,
                    "output_tokens": 0,
                },
            }
        try:
            text = out["choices"][0]["message"]["content"] or ""
        except (KeyError, IndexError, TypeError) as e:
            raise RuntimeError(
                f"llama.cpp server at {url} returned no chat reply: {str(out)[:300]!r}. "
                "Check that it serves a chat model with a chat template."
            ) from e
        t = out.get("timings") or {}
        usage = out.get("usage") or {}
        return {
            "reply": text,
            "error": None,
            "performance": {
                "tokens_per_second": float(t.get("predicted_per_second") or 0.0),
                "time_to_first_token": float(t.get("prompt_ms") or 0.0) / 1000.0,
                "input_tokens": int(usage.get("prompt_tokens") or 0),
                "output_tokens": int(usage.get("completion_tokens") or 0),
            },
        }

    return reply


# The Large phone chat (engineConfig.ts): 4096 tokens, greedy, thinking off, and
# the system prompt as the first message (how qwen4_app_lib renders TF_QWEN4_SYSTEM).
TENSORFOLD_CONTEXT = 4096
TENSORFOLD_SERVER_MODE = (
    "server: one TensorFold server, model loaded once; each turn sends the whole "
    "conversation, rendered as the phone's chat template, to /v1/completions"
)
# The template qwen4_app_lib renders (the server finds none in this checkpoint), and
# what it renders with enable_thinking false and no tools; see qwen4_chat_prompt.
QWEN4_TEMPLATE = "tokenizer-compat/chat_template.jinja"
QWEN4_TEMPLATE_SHA256 = (
    "33d8fe1cbc49b3320af4afe54b00b9cb14dbf26745e2284fa601bbf46eb958e0"
)
QWEN4_STOP = ["<|im_end|>", "<|endoftext|>"]
_TENSORFOLD_UNREACHABLE = (
    "Start it first with the Large env, --context "
    f"{TENSORFOLD_CONTEXT} --parallel 1 --prompt-cache-gib 0 (the command is in "
    ".local/drivers/offline-run-eval-dry-large.sh), and check --engine-url."
)


def check_qwen4_template(model_dir: str) -> str:
    """The checkpoint's chat template sha256, refused unless it is the one rendered here."""
    path = Path(model_dir) / QWEN4_TEMPLATE
    if not path.is_file():
        raise SystemExit(
            f"{path} is missing: --engine tensorfold-server renders the phone's chat "
            "template itself and needs --model-dir to be the served checkpoint folder."
        )
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    if sha != QWEN4_TEMPLATE_SHA256:
        raise SystemExit(
            f"{path} has sha256 {sha}, not the {QWEN4_TEMPLATE_SHA256} that "
            "qwen4_chat_prompt reproduces. Update qwen4_chat_prompt and its test "
            "fixture to the new template before a server-mode run."
        )
    return sha


def qwen4_chat_prompt(system: str, history: list[tuple[str, str]], user: str) -> str:
    """The prompt qwen4_app_lib renders for a chat turn: thinking off, no tools.

    The template always opens with its own effort line, then the system message,
    the turns (an assistant reply trimmed, behind an empty think block), and the
    generation prompt with the think block already closed.
    """
    out = "<|im_start|>system\nReasoning effort is set to off.<|im_end|>\n"
    if system:
        out += f"<|im_start|>system\n{system}<|im_end|>\n"
    for u, a in history:
        out += f"<|im_start|>user\n{u}<|im_end|>\n"
        out += f"<|im_start|>assistant\n<think></think>{a.strip()}<|im_end|>\n"
    out += f"<|im_start|>user\n{user}<|im_end|>\n"
    return out + "<|im_start|>assistant\n<think></think>"


def tensorfold_server_model(engine_url: str) -> str:
    """The served model id from /v1/models, checked against the phone's window."""
    url = engine_url.rstrip("/") + "/v1/models"
    try:
        listing = _http_json(
            url, server="TensorFold server", remedy=_TENSORFOLD_UNREACHABLE
        )
    except _LlamaHTTPError as e:
        raise SystemExit(
            f"{url} answered {e}. Is --engine-url a TensorFold server started "
            "without an API key on loopback?"
        ) from e
    models = listing.get("data") if isinstance(listing, dict) else None
    if not models:
        raise SystemExit(
            f"{url} lists no model: {str(listing)[:300]!r}. Is --engine-url a "
            "TensorFold server?"
        )
    window = models[0].get("max_model_len")
    if window != TENSORFOLD_CONTEXT:
        raise SystemExit(
            f"The TensorFold server at {engine_url} runs a {window}-token context; the "
            f"phone's is {TENSORFOLD_CONTEXT}. Restart it with --context "
            f"{TENSORFOLD_CONTEXT}."
        )
    return str(models[0]["id"])


def tensorfold_server_runner(
    engine_url: str,
    model: str,
    system_prompt: str,
    timeout: float = _HTTP_TIMEOUT,
) -> Callable[[list[tuple[str, str]], str, int], dict]:
    """A reply function over a running TensorFold server's completions endpoint.

    The checkpoint has no template the server reads, so each turn is rendered
    here as the phone's engine renders it and sent as a raw prompt. Temperature 0
    is greedy on the server whatever its sampling defaults. Any HTTP error but a
    context refusal stops the run, so no task is saved with it.
    """
    url = engine_url.rstrip("/") + "/v1/completions"

    def reply(history: list[tuple[str, str]], user: str, max_new: int) -> dict:
        payload = {
            "model": model,
            "prompt": qwen4_chat_prompt(system_prompt, history, user),
            "temperature": 0,
            "max_tokens": max_new,
            "stop": QWEN4_STOP,
            "stream": False,
        }
        try:
            out = _http_json(
                url,
                payload,
                timeout=timeout,
                server="TensorFold server",
                remedy=_TENSORFOLD_UNREACHABLE,
            )
        except _LlamaHTTPError as e:
            if e.status == 400 and "context_length_exceeded" in e.body:
                # The phone's engine refuses the same turn as ContextFull.
                return {
                    "reply": "",
                    "error": "ContextFull",
                    "performance": {
                        "tokens_per_second": 0.0,
                        "time_to_first_token": 0.0,
                        "input_tokens": 0,
                        "output_tokens": 0,
                    },
                }
            raise SystemExit(
                f"The TensorFold server at {url} refused a turn: {e}. The run stopped "
                "and this task was not saved; fix the server or request and rerun "
                "to resume."
            ) from e
        try:
            text = out["choices"][0]["text"]
        except (KeyError, IndexError, TypeError) as e:
            raise RuntimeError(
                f"TensorFold server at {url} returned no completion: {str(out)[:300]!r}."
            ) from e
        t = out.get("tensorfold") or {}
        usage = out.get("usage") or {}
        return {
            "reply": text,
            "error": None,
            "performance": {
                "tokens_per_second": float(t.get("tokens_per_second") or 0.0),
                "time_to_first_token": float(t.get("prefill_seconds") or 0.0),
                "input_tokens": int(usage.get("prompt_tokens") or 0),
                "output_tokens": int(usage.get("completion_tokens") or 0),
            },
        }

    return reply


def _git_head(start: Path) -> str | None:
    for parent in [start, *start.parents]:
        if (parent / ".git").exists():
            out = subprocess.run(
                ["git", "-C", str(parent), "rev-parse", "HEAD"],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
                env={"PATH": os.environ.get("PATH", "")},
            )
            return out.stdout.strip() or None
    return None


def _write_json_atomic(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def _open_progress(progress_dir: Path, fingerprint: dict) -> dict:
    """The saved run's manifest, created on a first start; refuses a different run."""
    manifest_path = progress_dir / "manifest.json"
    if manifest_path.is_file():
        saved = json.loads(manifest_path.read_text(encoding="utf-8"))
        differs = [
            k
            for k in sorted(set(fingerprint) | set(saved["fingerprint"]))
            if fingerprint.get(k) != saved["fingerprint"].get(k)
        ]
        if differs:
            mode = (
                f" It was generated in {saved['fingerprint'].get('mode')!r} mode; tasks "
                "from one engine mode are never reused in another."
                if "mode" in differs
                else ""
            )
            raise IntakeError(
                f"{progress_dir} holds a dry run with a different {', '.join(differs)}."
                f"{mode} Mixing runs would corrupt the scorecard: use another "
                "--out-dir, or delete that folder to start over."
            )
        return saved
    now = datetime.now(timezone.utc)
    manifest = {
        "fingerprint": fingerprint,
        "run_id": "dry-" + now.strftime("%Y%m%dT%H%M%SZ"),
        "timestamp": now.isoformat(),
    }
    _write_json_atomic(manifest_path, manifest)
    return manifest


def run_dry(
    task_set: dict,
    reply_fn: Callable[[list[tuple[str, str]], str, int], dict],
    *,
    model_id: str,
    engine_pin: str,
    system_prompt: str,
    device_class: str,
    max_new_default: int = 512,
    engine_env: dict[str, str] | None = None,
    mode: str = ASK_MODE,
    multi_turn: str = "replayed as a transcript",
    extra_settings: dict | None = None,
    device_model: str = "Mac (dry run)",
    progress_dir: Path | None = None,
    fingerprint: dict | None = None,
    generate_only: bool = False,
    on_task: Callable[[str, bool], None] | None = None,
) -> dict | None:
    """An export-shaped result from the Mac engine, for the same pipeline.

    With ``progress_dir`` each finished task is saved as ``<task_id>.json`` the
    moment it ends, and a rerun skips those. ``generate_only`` returns None once
    every task is saved.
    """
    manifest = _open_progress(progress_dir, fingerprint or {}) if progress_dir else None
    scenarios = []
    for task in task_set["tasks"]:
        saved = progress_dir / f"{task['id']}.json" if progress_dir else None
        if saved and saved.is_file():
            scenarios.append(json.loads(saved.read_text(encoding="utf-8")))
            if on_task:
                on_task(task["id"], True)
            continue
        if on_task:
            on_task(task["id"], False)
        started = time.time()
        history: list[tuple[str, str]] = []
        turns = []
        status, error = "UNJUDGED", None
        for want in task["turns"]:
            out = reply_fn(
                history, want["user_message"], task.get("max_new", max_new_default)
            )
            turns.append(
                {
                    "user_message": want["user_message"],
                    "agent_response": out["reply"],
                    "agent_tools": [],
                    "performance": out["performance"],
                    **({"error": out["error"]} if out["error"] else {}),
                }
            )
            if out["error"]:
                status, error = "INFRA_ERROR", out["error"]
                break
            history.append((want["user_message"], out["reply"]))
        scenario = {
            "scenario_id": task["id"],
            "category": task.get("category"),
            "status": status,
            "elapsed_s": round(time.time() - started, 1),
            "turns": turns,
        }
        if error:
            scenario["error"] = error
        if saved:
            _write_json_atomic(saved, scenario)
        scenarios.append(scenario)
    if generate_only:
        return None
    prompt_bytes = system_prompt.encode("utf-8")
    now = datetime.now(timezone.utc)
    return {
        "format": FORMAT,
        "run_id": (
            manifest["run_id"] if manifest else "dry-" + now.strftime("%Y%m%dT%H%M%SZ")
        ),
        "timestamp": manifest["timestamp"] if manifest else now.isoformat(),
        "complete": True,
        "config": {"agent_model": model_id, "harness": HARNESS, "model": ""},
        "task_set": {
            "version": task_set["data"].get("version"),
            "sha256": task_set["sha256"],
        },
        "device": {
            "model": device_model,
            "os_version": "macOS" if device_model.startswith("Mac") else "n/a",
            "device_class": device_class,
        },
        "build": {
            "version": "dry-run",
            "number": "dry-run",
            "commit": _git_head(REPO_ROOT) or "unknown",
        },
        "engine": {
            "pins": engine_pin,
            "settings": {
                "temperature": 0,
                "mode": mode,
                "multi_turn": multi_turn,
                "max_new": max_new_default,
                "env": dict(sorted((engine_env or {}).items())),
                **(extra_settings or {}),
            },
        },
        "system_prompt": {
            "sha256": hashlib.sha256(prompt_bytes).hexdigest(),
            "tokens": "not measured in a dry run",
            "chars": len(system_prompt),
        },
        "scenarios": scenarios,
    }


# ---------------------------------------------------------------------------


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description=(__doc__ or "").split("\n\n", 1)[0],
        epilog=(__doc__ or "").split("\n\n", 1)[1],
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p.add_argument(
        "export", nargs="?", help="offline-eval-<run_id>.json from the phone"
    )
    p.add_argument("--task-set", type=Path, default=DEFAULT_TASK_SET)
    p.add_argument("--out-dir", type=Path, help="default: eval/results/phone-<run_id>")
    p.add_argument("--model", default=DEFAULT_EVAL_MODEL, help="Claude judge model id")
    p.add_argument("--device-class", help="overrides the export's device.device_class")
    p.add_argument(
        "--dry-run", action="store_true", help="run a model on THIS Mac (see below)"
    )
    p.add_argument(
        "--engine",
        choices=["tensorfold", "tensorfold-server", "llama"],
        help="dry run only; required",
    )
    p.add_argument(
        "--model-dir",
        help="dry run only; required: the model folder (llama: a label for the "
        "server's model file; the server holds the file)",
    )
    p.add_argument(
        "--engine-bin",
        help="dry run: path to qwen4-app-check (tensorfold-server: the server binary, "
        "read only for its checkout's commit)",
    )
    p.add_argument(
        "--engine-url",
        help="dry run, llama or tensorfold-server: the running server, "
        "e.g. http://127.0.0.1:8080",
    )
    p.add_argument(
        "--engine-pin",
        help="dry run: engine commit; default: git HEAD of the binary's checkout "
        "(llama: the server's build from /props)",
    )
    p.add_argument(
        "--system-prompt-file", type=Path, help="dry run: the offline system prompt"
    )
    p.add_argument(
        "--engine-env",
        action="append",
        default=[],
        metavar="NAME=VALUE",
        help="dry run: a TF_QWEN4_*/TF_WO_* setting; adds to or replaces the Large "
        "defaults (ROUTED, RESIDENT_Q8, RESIDENT_Q8_FILE, EXPERT_CACHE_MB=1024). "
        "tensorfold-server: the env the server was started with, recorded only",
    )
    p.add_argument(
        "--generate-only",
        action="store_true",
        help="dry run: save the generated tasks and stop; judge by rerunning without it",
    )
    return p


def _engine_env(pairs: list[str]) -> dict[str, str]:
    env = dict(DEFAULT_TENSORFOLD_ENV)
    for pair in pairs:
        name, sep, value = pair.partition("=")
        if not sep or not _ENGINE_ENV_NAME.match(name) or name == "TF_QWEN4_SYSTEM":
            raise SystemExit(
                f"--engine-env {pair!r}: use NAME=VALUE with a TF_QWEN4_* or TF_WO_* "
                "name; the system prompt comes from --system-prompt-file."
            )
        env[name] = value
    return env


def _no_engine_needed(history: list[tuple[str, str]], user: str, max_new: int) -> dict:
    raise RuntimeError("every task is saved; no engine turn should run")


def _dry_export(args: argparse.Namespace, task_set: dict) -> dict | None:
    missing = [
        f
        for f, v in (("--engine", args.engine), ("--model-dir", args.model_dir))
        if not v
    ]
    if missing:
        raise SystemExit(
            f"--dry-run runs a model on this Mac and needs an explicit {' and '.join(missing)}."
        )
    llama = args.engine == "llama"
    served = args.engine == "tensorfold-server"
    if llama:
        if not args.engine_url:
            raise SystemExit(
                "--engine llama needs --engine-url, the llama.cpp server's base URL "
                "(e.g. http://<host>:8080)."
            )
    elif served:
        if not args.engine_url:
            raise SystemExit(
                "--engine tensorfold-server needs --engine-url, the running TensorFold "
                "server's base URL (e.g. http://127.0.0.1:8090)."
            )
    elif not args.engine_bin or not Path(args.engine_bin).is_file():
        raise SystemExit(
            "--engine-bin must be a built qwen4-app-check (`zig build qwen4-app-check` in "
            "the TensorFold checkout, then zig-out/bin/qwen4-app-check)."
        )
    if not args.system_prompt_file or not args.system_prompt_file.is_file():
        raise SystemExit(
            "--system-prompt-file must name the offline system prompt to test."
        )
    if not args.out_dir:
        raise SystemExit(
            "--dry-run needs --out-dir: its per-task progress lives there, "
            "and a rerun resumes from it."
        )
    out_dir = args.out_dir
    prompt = args.system_prompt_file.read_text(encoding="utf-8")
    if llama:
        if args.engine_env:
            raise SystemExit("--engine-env is for tensorfold; llama takes none.")
        pin = args.engine_pin or llama_pin(llama_server_props(args.engine_url))
        if not pin:
            raise SystemExit(
                f"The server at {args.engine_url} reports no build_info in /props; "
                "pass --engine-pin (the llama.cpp build or image digest)."
            )
        print(
            f"DRY RUN: {args.model_dir} on the llama.cpp server at {args.engine_url} "
            f"(build {pin}).",
            file=sys.stderr,
        )
        env: dict[str, str] = {}
    elif served:
        pin = args.engine_pin or (
            _git_head(Path(args.engine_bin).resolve().parent)
            if args.engine_bin
            else None
        )
        if not pin:
            raise SystemExit(
                "--engine tensorfold-server needs --engine-pin (the TensorFold commit "
                "the server was built from) or --engine-bin (the server binary, inside "
                "its git checkout)."
            )
        env = _engine_env(args.engine_env)
        template_sha = check_qwen4_template(args.model_dir)
    else:
        pin = args.engine_pin or _git_head(Path(args.engine_bin).resolve().parent)
        if not pin:
            raise SystemExit(
                "Pass --engine-pin: no git checkout found above --engine-bin."
            )
        print(
            f"DRY RUN: loading {args.model_dir} with {args.engine} ON THIS MAC. This is "
            "memory-heavy; SRE schedules it. Stop now (Ctrl-C) if that was not the plan.",
            file=sys.stderr,
        )
        env = _engine_env(args.engine_env)
    device_class = args.device_class or f"dry-run-{args.engine}"
    fingerprint = {
        "task_set_sha256": task_set["sha256"],
        "engine": args.engine,
        "engine_pin": pin,
        "model_dir": str(args.model_dir),
        "system_prompt_sha256": hashlib.sha256(prompt.encode("utf-8")).hexdigest(),
        "engine_env": dict(sorted(env.items())),
        "mode": LLAMA_MODE if llama else TENSORFOLD_SERVER_MODE if served else ASK_MODE,
    }
    if served:
        fingerprint["chat_template_sha256"] = template_sha

    def announce(task_id: str, resumed: bool) -> None:
        print(
            f"{'SKIP (saved)' if resumed else 'TASK'} {task_id}",
            file=sys.stderr,
            flush=True,
        )

    if llama:
        reply_fn = llama_runner(args.engine_url, prompt)
        run_kw: dict = {
            "mode": LLAMA_MODE,
            "multi_turn": "sent as the chat transcript",
            "extra_settings": {
                "context": LLAMA_CONTEXT,
                "seed": LLAMA_SEED,
                "thinking": "off",
            },
            "device_model": "llama.cpp server (dry run)",
        }
    elif served:
        progress = out_dir / "generated"
        if all((progress / f"{t['id']}.json").is_file() for t in task_set["tasks"]):
            reply_fn = _no_engine_needed
        else:
            model = tensorfold_server_model(args.engine_url)
            print(
                f"DRY RUN: {args.model_dir} on the TensorFold server at "
                f"{args.engine_url} (serving {model!r}, commit {pin}).",
                file=sys.stderr,
            )
            reply_fn = tensorfold_server_runner(args.engine_url, model, prompt)
        run_kw = {
            "mode": TENSORFOLD_SERVER_MODE,
            "multi_turn": "rendered as the phone's chat template, the whole conversation",
            "extra_settings": {
                "context": TENSORFOLD_CONTEXT,
                "thinking": "off",
                "chat_template_sha256": template_sha,
                "stop": QWEN4_STOP,
                "env_source": "declared; set on the server process when it started",
            },
        }
    else:
        reply_fn = tensorfold_runner(
            args.engine_bin, args.model_dir, prompt, engine_env=env
        )
        run_kw = {}
    return run_dry(
        task_set,
        reply_fn,
        **run_kw,
        model_id=Path(args.model_dir).name,
        engine_pin=pin,
        system_prompt=prompt,
        device_class=device_class,
        engine_env=env,
        progress_dir=out_dir / "generated",
        fingerprint=fingerprint,
        generate_only=args.generate_only,
        on_task=announce,
    )


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        task_set = load_task_set(args.task_set)
        if args.dry_run:
            export = _dry_export(args, task_set)
            if export is None:
                print(f"Generated every task into {args.out_dir / 'generated'}")
                return 0
        elif args.export:
            export = json.loads(Path(args.export).read_text(encoding="utf-8"))
        else:
            raise SystemExit("Give the phone's export file, or --dry-run.")
        validate_export(export, task_set, args.device_class)
        from gaia.eval.judge_client import (  # pylint: disable=import-outside-toplevel
            make_judge_client,
        )

        client = make_judge_client(model=args.model)
        out_dir = (
            args.out_dir or REPO_ROOT / "eval" / "results" / f"phone-{export['run_id']}"
        )
        scorecard = judge_export(
            export,
            task_set,
            client,
            model=args.model,
            device_class=args.device_class,
            cache_dir=out_dir / "judged",
            extra_meta={"dry_run": True} if args.dry_run else None,
        )
    except IntakeError as e:
        print(e, file=sys.stderr)
        return 2
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "export.json").write_text(json.dumps(export, indent=2), encoding="utf-8")
    (out_dir / "scorecard.json").write_text(
        json.dumps(scorecard, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    (out_dir / "meta.json").write_text(
        json.dumps(baseline_meta(scorecard), indent=2), encoding="utf-8"
    )
    (out_dir / "summary.md").write_text(write_summary_md(scorecard), encoding="utf-8")
    s = scorecard["summary"]
    print(f"Output: {out_dir}")
    print(
        f"{s['passed']}/{s['total_scenarios']} passed; infra_error {s['infra_error']}, errored {s['errored']}"
    )
    return 1 if s["errored"] else 0


if __name__ == "__main__":
    sys.exit(main())
