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


def test_dry_run_llama_needs_an_engine_url(task_set):
    with pytest.raises(SystemExit, match="--engine-url"):
        jpe.main(
            ["--dry-run", "--engine", "llama", "--model-dir", "x"]
            + ["--task-set", str(task_set["path"])]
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


# ---------------------------------------------------------------------------
# Dry run: per-task progress, with a fake engine binary
# ---------------------------------------------------------------------------

FAKE_ENGINE = """#!{python}
import json, os, sys
here = os.path.dirname(os.path.abspath(__file__))
log = os.path.join(here, "calls.jsonl")
n = sum(1 for _ in open(log)) + 1 if os.path.exists(log) else 1
with open(log, "a") as f:
    f.write(json.dumps({{"argv": sys.argv[1:], "system": os.environ.get("TF_QWEN4_SYSTEM"),
        "env": {{k: v for k, v in os.environ.items() if k.startswith("TF_QWEN4_")}}}}) + "\\n")
fail = os.path.join(here, "fail_on_call")
if os.path.exists(fail) and int(open(fail).read()) == n:
    print("segfault-ish noise")
    sys.exit(1)
print("loaded\\n>>> x\\n<<< reply %d" % n)
print("[rc=0 error= prompt_tokens=12 prefill_s=0.25 (48.0 tok/s) generated=5 decode=30.50 tok/s context=17]")
"""


@pytest.fixture
def engine(tmp_path):
    d = tmp_path / "engine"
    d.mkdir()
    binary = d / "qwen4-app-check"
    import sys

    binary.write_text(FAKE_ENGINE.format(python=sys.executable))
    binary.chmod(0o755)
    prompt = tmp_path / "prompt.txt"
    prompt.write_text("You are small.")
    return {"bin": binary, "dir": d, "prompt": prompt}


def calls(engine):
    log = engine["dir"] / "calls.jsonl"
    if not log.exists():
        return []
    return [json.loads(line) for line in log.read_text().splitlines()]


def dry_args(task_set, engine, out, *extra):
    return [
        "--dry-run",
        "--generate-only",
        "--engine",
        "tensorfold",
        "--engine-bin",
        str(engine["bin"]),
        "--engine-pin",
        "abc123",
        "--model-dir",
        "/models/Q",
        "--system-prompt-file",
        str(engine["prompt"]),
        "--task-set",
        str(task_set["path"]),
        "--out-dir",
        str(out),
        *extra,
    ]


def test_dry_run_saves_each_task_and_the_turns_reach_the_engine(
    task_set, engine, tmp_path
):
    out = tmp_path / "out"
    assert jpe.main(dry_args(task_set, engine, out)) == 0
    saved = sorted(p.name for p in (out / "generated").glob("offline_*.json"))
    assert saved == ["offline_a.json", "offline_b.json"]
    got = calls(engine)
    assert len(got) == 3
    assert got[0]["argv"] == ["/models/Q", "ask", "Capital of France?", "512"]
    assert got[1]["argv"][2] == "My word is mango."
    assert got[2]["argv"][2] == (
        "User: My word is mango.\nAssistant: reply 2\nUser: What was my word?"
    )
    assert got[0]["system"] == "You are small."
    for name, value in jpe.DEFAULT_TENSORFOLD_ENV.items():
        assert got[0]["env"][name] == value


def test_dry_run_resume_skips_finished_tasks_and_keeps_the_run(
    task_set, engine, tmp_path
):
    out = tmp_path / "out"
    jpe.main(dry_args(task_set, engine, out))
    first = json.loads((out / "generated" / "manifest.json").read_text())
    assert jpe.main(dry_args(task_set, engine, out)) == 0
    assert len(calls(engine)) == 3
    assert json.loads((out / "generated" / "manifest.json").read_text()) == first


def test_dry_run_killed_mid_run_resumes_at_the_next_task(task_set, engine, tmp_path):
    out = tmp_path / "out"
    (engine["dir"] / "fail_on_call").write_text("2")
    with pytest.raises(RuntimeError, match="no reply/stats block"):
        jpe.main(dry_args(task_set, engine, out))
    assert (out / "generated" / "offline_a.json").is_file()
    assert not (out / "generated" / "offline_b.json").exists()
    (engine["dir"] / "fail_on_call").unlink()
    assert jpe.main(dry_args(task_set, engine, out)) == 0
    asked = [c["argv"][2] for c in calls(engine)]
    assert asked.count("Capital of France?") == 1
    assert asked.count("My word is mango.") == 2
    assert (out / "generated" / "offline_b.json").is_file()


@pytest.mark.parametrize(
    "change, needle",
    [
        (lambda e: e["prompt"].write_text("Another prompt."), "system_prompt_sha256"),
        (lambda e: None, "engine_env"),
    ],
)
def test_dry_run_refuses_to_mix_runs(
    task_set, engine, tmp_path, change, needle, capsys
):
    out = tmp_path / "out"
    jpe.main(dry_args(task_set, engine, out))
    change(engine)
    extra = (
        ["--engine-env", "TF_QWEN4_EXPERT_CACHE_MB=2048"]
        if needle == "engine_env"
        else []
    )
    assert jpe.main(dry_args(task_set, engine, out, *extra)) == 2
    assert needle in capsys.readouterr().err
    assert len(calls(engine)) == 3


def test_dry_run_refuses_a_changed_task_set(task_set, engine, tmp_path, capsys):
    out = tmp_path / "out"
    jpe.main(dry_args(task_set, engine, out))
    other = dict(TASKS, version=2)
    path = tmp_path / "other_tasks.json"
    path.write_text(json.dumps(other))
    args = dry_args(task_set, engine, out)
    args[args.index("--task-set") + 1] = str(path)
    assert jpe.main(args) == 2
    assert "task_set_sha256" in capsys.readouterr().err


def test_dry_run_needs_an_out_dir_and_a_valid_engine_env(task_set, engine, tmp_path):
    args = dry_args(task_set, engine, tmp_path / "o")
    no_out = args[: args.index("--out-dir")]
    with pytest.raises(SystemExit, match="--out-dir"):
        jpe.main(no_out)
    with pytest.raises(SystemExit, match="TF_QWEN4"):
        jpe.main(args + ["--engine-env", "PATH=/x"])


def test_dry_run_export_records_the_engine_mode_and_env(task_set, engine, tmp_path):
    out = tmp_path / "out"
    export = jpe.run_dry(
        task_set,
        lambda h, u, n: {
            "reply": "r",
            "error": None,
            "performance": PERF,
        },
        model_id="Q",
        engine_pin="abc",
        system_prompt="p",
        device_class="mac-dry-run-tensorfold",
        engine_env=jpe.DEFAULT_TENSORFOLD_ENV,
        progress_dir=out / "generated",
        fingerprint={"k": 1},
    )
    settings = export["engine"]["settings"]
    assert settings["mode"] == jpe.ASK_MODE
    assert settings["env"]["TF_QWEN4_EXPERT_CACHE_MB"] == "1024"
    assert (
        export["run_id"]
        == json.loads((out / "generated" / "manifest.json").read_text())["run_id"]
    )


class _FakeResp:
    def __init__(self, body):
        self._b = json.dumps(body).encode()

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return self._b


def _llama_server(monkeypatch, n_ctx=4096, reply="Paris"):
    seen = []

    def urlopen(req, timeout=None):
        if req.data is None:
            seen.append(("GET", req.full_url, None))
            return _FakeResp(
                {
                    "build_info": "b9999-abcdef0",
                    "default_generation_settings": {"n_ctx": n_ctx},
                }
            )
        body = json.loads(req.data)
        seen.append(("POST", req.full_url, body))
        return _FakeResp(
            {
                "choices": [{"message": {"content": reply}}],
                "usage": {"prompt_tokens": 12, "completion_tokens": 3},
                "timings": {"prompt_ms": 250.0, "predicted_per_second": 18.5},
            }
        )

    monkeypatch.setattr(jpe.urllib.request, "urlopen", urlopen)
    return seen


def test_llama_runner_request_shape(monkeypatch):
    seen = _llama_server(monkeypatch)
    out = jpe.llama_runner("http://h:1/", "SYS")([("hi", "hello")], "next", 512)
    method, url, body = seen[0]
    assert url == "http://h:1/v1/chat/completions"
    assert body["messages"] == [
        {"role": "system", "content": "SYS"},
        {"role": "user", "content": "hi"},
        {"role": "assistant", "content": "hello"},
        {"role": "user", "content": "next"},
    ]
    assert (body["temperature"], body["seed"], body["max_tokens"]) == (0, 42, 512)
    assert body["chat_template_kwargs"] == {"enable_thinking": False}
    assert body["stream"] is False
    assert out["reply"] == "Paris" and out["error"] is None
    assert out["performance"] == {
        "tokens_per_second": 18.5,
        "time_to_first_token": 0.25,
        "input_tokens": 12,
        "output_tokens": 3,
    }


def test_llama_dry_run_pins_the_server_build_and_records_settings(
    task_set, engine, tmp_path, monkeypatch
):
    seen = _llama_server(monkeypatch)
    out = tmp_path / "out"
    args = [
        "--dry-run",
        "--generate-only",
        "--engine",
        "llama",
        "--engine-url",
        "http://h:1",
        "--model-dir",
        "Qwen3.5-2B-UD-Q4_K_XL",
        "--system-prompt-file",
        str(engine["prompt"]),
        "--task-set",
        str(task_set["path"]),
        "--out-dir",
        str(out),
    ]
    assert jpe.main(args) == 0
    posts = [b for m, _, b in seen if m == "POST"]
    assert [p["messages"][-1]["content"] for p in posts] == [
        "Capital of France?",
        "My word is mango.",
        "What was my word?",
    ]
    assert posts[0]["messages"][0]["content"] == "You are small."
    manifest = json.loads((out / "generated" / "manifest.json").read_text())
    assert manifest["fingerprint"]["engine_pin"] == "b9999-abcdef0"
    assert manifest["fingerprint"]["engine"] == "llama"


def test_llama_server_with_the_wrong_context_is_refused(monkeypatch):
    _llama_server(monkeypatch, n_ctx=8192)
    with pytest.raises(SystemExit, match="--ctx-size 4096"):
        jpe.llama_server_props("http://h:1")


def test_llama_unreachable_server_fails_loudly(monkeypatch):
    def boom(req, timeout=None):
        raise jpe.urllib.error.URLError("refused")

    monkeypatch.setattr(jpe.urllib.request, "urlopen", boom)
    with pytest.raises(SystemExit, match="not reachable"):
        jpe.llama_server_props("http://h:1")


# ---------------------------------------------------------------------------
# tensorfold-server: one running TensorFold server, the model loaded once
# ---------------------------------------------------------------------------

# Rendered from the checkpoint's tokenizer-compat/chat_template.jinja (sha256
# QWEN4_TEMPLATE_SHA256), the template qwen4_app_lib renders, with Jinja2 3.1.6:
# messages = [system "You are GAIA.", user "My word is mango.", assistant
# "Noted.", user "What was my word?"], enable_thinking=False, no tools,
# add_generation_prompt=True.
QWEN4_TWO_TURN_FIXTURE = (
    "<|im_start|>system\nReasoning effort is set to off.<|im_end|>\n"
    "<|im_start|>system\nYou are GAIA.<|im_end|>\n"
    "<|im_start|>user\nMy word is mango.<|im_end|>\n"
    "<|im_start|>assistant\n<think></think>Noted.<|im_end|>\n"
    "<|im_start|>user\nWhat was my word?<|im_end|>\n"
    "<|im_start|>assistant\n<think></think>"
)
QWEN4_ONE_TURN_FIXTURE = (
    "<|im_start|>system\nReasoning effort is set to off.<|im_end|>\n"
    "<|im_start|>system\nYou are GAIA.<|im_end|>\n"
    "<|im_start|>user\nMy word is mango.<|im_end|>\n"
    "<|im_start|>assistant\n<think></think>"
)


def test_qwen4_chat_prompt_matches_the_engines_template():
    two = jpe.qwen4_chat_prompt(
        "You are GAIA.", [("My word is mango.", "Noted.")], "What was my word?"
    )
    assert two == QWEN4_TWO_TURN_FIXTURE
    assert jpe.qwen4_chat_prompt("You are GAIA.", [], "My word is mango.") == (
        QWEN4_ONE_TURN_FIXTURE
    )
    # the template trims an assistant reply before rendering it
    padded = jpe.qwen4_chat_prompt(
        "You are GAIA.", [("My word is mango.", "\n Noted. \n")], "What was my word?"
    )
    assert padded == QWEN4_TWO_TURN_FIXTURE


def _tensorfold_server(monkeypatch, window=4096, reply="Paris", error=None):
    seen = []

    def urlopen(req, timeout=None):
        if req.data is None:
            seen.append(("GET", req.full_url, None))
            return _FakeResp(
                {
                    "object": "list",
                    "data": [
                        {"id": "qwen4-35b-a3b", "object": "model"}
                        | ({"max_model_len": window} if window else {})
                    ],
                }
            )
        body = json.loads(req.data)
        seen.append(("POST", req.full_url, body))
        if error:
            raise jpe.urllib.error.HTTPError(
                req.full_url, error[0], "err", {}, _ErrBody(error[1])
            )
        return _FakeResp(
            {
                "choices": [{"text": reply, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 40, "completion_tokens": 7},
                "tensorfold": {"tokens_per_second": 9.5, "prefill_seconds": 1.25},
            }
        )

    monkeypatch.setattr(jpe.urllib.request, "urlopen", urlopen)
    return seen


class _ErrBody:
    def __init__(self, text):
        self._b = text.encode()

    def read(self, *a):
        return self._b

    def close(self):
        pass


@pytest.fixture
def model_dir(tmp_path, monkeypatch):
    d = tmp_path / "Qwen4-35B-A3B-NVFP4"
    (d / "tokenizer-compat").mkdir(parents=True)
    tpl = d / "tokenizer-compat" / "chat_template.jinja"
    tpl.write_text("{#- stand-in template -#}")
    monkeypatch.setattr(
        jpe, "QWEN4_TEMPLATE_SHA256", jpe.hashlib.sha256(tpl.read_bytes()).hexdigest()
    )
    return d


def server_args(task_set, engine, out, model_dir, *extra):
    return [
        "--dry-run",
        "--generate-only",
        "--engine",
        "tensorfold-server",
        "--engine-url",
        "http://127.0.0.1:8090",
        "--engine-pin",
        "abc123",
        "--model-dir",
        str(model_dir),
        "--system-prompt-file",
        str(engine["prompt"]),
        "--task-set",
        str(task_set["path"]),
        "--out-dir",
        str(out),
        *extra,
    ]


def test_tensorfold_server_request_shape(monkeypatch):
    seen = _tensorfold_server(monkeypatch)
    run = jpe.tensorfold_server_runner("http://h:1/", "qwen4-35b-a3b", "You are GAIA.")
    out = run([("My word is mango.", "Noted.")], "What was my word?", 512)
    method, url, body = seen[0]
    assert (method, url) == ("POST", "http://h:1/v1/completions")
    assert body == {
        "model": "qwen4-35b-a3b",
        "prompt": QWEN4_TWO_TURN_FIXTURE,
        "temperature": 0,
        "max_tokens": 512,
        "stop": ["<|im_end|>", "<|endoftext|>"],
        "stream": False,
    }
    assert out["reply"] == "Paris" and out["error"] is None
    assert out["performance"] == {
        "tokens_per_second": 9.5,
        "time_to_first_token": 1.25,
        "input_tokens": 40,
        "output_tokens": 7,
    }


def test_tensorfold_server_context_refusal_is_the_phones_context_full(monkeypatch):
    _tensorfold_server(
        monkeypatch,
        error=(400, '{"error": {"code": "context_length_exceeded"}}'),
    )
    out = jpe.tensorfold_server_runner("http://h:1", "m", "SYS")([], "hi", 512)
    assert out["error"] == "ContextFull" and out["reply"] == ""


def test_tensorfold_server_dry_run_loads_nothing_and_sends_the_conversation(
    task_set, engine, tmp_path, monkeypatch, model_dir
):
    seen = _tensorfold_server(monkeypatch)
    out = tmp_path / "out"
    assert jpe.main(server_args(task_set, engine, out, model_dir)) == 0
    assert calls(engine) == []
    assert seen[0] == ("GET", "http://127.0.0.1:8090/v1/models", None)
    prompts = [b["prompt"] for m, _, b in seen if m == "POST"]
    assert prompts[2] == jpe.qwen4_chat_prompt(
        "You are small.", [("My word is mango.", "Paris")], "What was my word?"
    )
    assert prompts[0].endswith(
        "<|im_start|>user\nCapital of France?<|im_end|>\n"
        "<|im_start|>assistant\n<think></think>"
    )
    fp = json.loads((out / "generated" / "manifest.json").read_text())["fingerprint"]
    assert fp["engine"] == "tensorfold-server"
    assert fp["mode"] == jpe.TENSORFOLD_SERVER_MODE
    assert fp["chat_template_sha256"] == jpe.QWEN4_TEMPLATE_SHA256
    assert fp["engine_env"] == dict(sorted(jpe.DEFAULT_TENSORFOLD_ENV.items()))


@pytest.mark.parametrize("status", [400, 500])
def test_tensorfold_server_error_stops_the_run_and_saves_nothing(
    task_set, engine, tmp_path, monkeypatch, model_dir, status
):
    _tensorfold_server(
        monkeypatch,
        error=(
            status,
            '{"error": {"message": "this checkpoint has no chat template"}}',
        ),
    )
    out = tmp_path / "out"
    with pytest.raises(SystemExit, match="no chat template.*not saved"):
        jpe.main(server_args(task_set, engine, out, model_dir))
    assert not list((out / "generated").glob("offline_*.json"))


def test_tensorfold_server_judging_rerun_needs_no_server(
    task_set, engine, tmp_path, monkeypatch, model_dir
):
    _tensorfold_server(monkeypatch)
    out = tmp_path / "out"
    assert jpe.main(server_args(task_set, engine, out, model_dir)) == 0

    def down(req, timeout=None):
        raise AssertionError("no request once every task is saved")

    monkeypatch.setattr(jpe.urllib.request, "urlopen", down)
    args = server_args(task_set, engine, out, model_dir)
    args.remove("--generate-only")
    export = jpe._dry_export(jpe._parser().parse_args(args), task_set)
    settings = export["engine"]["settings"]
    assert settings["mode"] == jpe.TENSORFOLD_SERVER_MODE
    assert settings["context"] == 4096
    assert settings["chat_template_sha256"] == jpe.QWEN4_TEMPLATE_SHA256
    assert export["device"]["device_class"] == "dry-run-tensorfold-server"


def test_tensorfold_server_refuses_another_chat_template(
    task_set, engine, tmp_path, monkeypatch, model_dir
):
    _tensorfold_server(monkeypatch)
    (model_dir / "tokenizer-compat" / "chat_template.jinja").write_text("changed")
    with pytest.raises(SystemExit, match="Update qwen4_chat_prompt"):
        jpe.main(server_args(task_set, engine, tmp_path / "out", model_dir))
    with pytest.raises(SystemExit, match="is missing"):
        jpe.main(server_args(task_set, engine, tmp_path / "out", tmp_path / "nope"))


@pytest.mark.parametrize(
    "first, second",
    [("ask", "server"), ("server", "ask")],
)
def test_ask_and_server_runs_never_share_saved_tasks(
    task_set, engine, tmp_path, monkeypatch, capsys, model_dir, first, second
):
    _tensorfold_server(monkeypatch)
    out = tmp_path / "out"

    def ask(*a):
        args = dry_args(*a)
        args[args.index("--model-dir") + 1] = str(model_dir)
        return args

    make = {
        "ask": lambda: ask(task_set, engine, out),
        "server": lambda: server_args(task_set, engine, out, model_dir),
    }
    assert jpe.main(make[first]()) == 0
    before = len(calls(engine))
    assert jpe.main(make[second]()) == 2
    err = capsys.readouterr().err
    assert "engine" in err and "mode" in err and "never reused" in err
    assert len(calls(engine)) == before


def test_tensorfold_server_with_the_wrong_context_is_refused(monkeypatch):
    _tensorfold_server(monkeypatch, window=32768)
    with pytest.raises(SystemExit, match="--context 4096"):
        jpe.tensorfold_server_model("http://h:1")
    _tensorfold_server(monkeypatch, window=None)
    with pytest.raises(SystemExit, match="--context 4096"):
        jpe.tensorfold_server_model("http://h:1")


def test_tensorfold_server_unreachable_fails_loudly(
    task_set, engine, tmp_path, monkeypatch, model_dir
):
    def boom(req, timeout=None):
        raise jpe.urllib.error.URLError("refused")

    monkeypatch.setattr(jpe.urllib.request, "urlopen", boom)
    with pytest.raises(
        SystemExit, match="TensorFold server not reachable.*--context 4096"
    ):
        jpe.main(server_args(task_set, engine, tmp_path / "out", model_dir))
    assert not (tmp_path / "out" / "generated" / "offline_a.json").exists()


def test_tensorfold_server_needs_a_url_and_a_pin(task_set, engine, tmp_path, model_dir):
    args = server_args(task_set, engine, tmp_path / "o", model_dir)
    i = args.index("--engine-url")
    with pytest.raises(SystemExit, match="needs --engine-url"):
        jpe.main(args[:i] + args[i + 2 :])
    i = args.index("--engine-pin")
    with pytest.raises(SystemExit, match="--engine-pin"):
        jpe.main(args[:i] + args[i + 2 :])
