# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The phone's offline system prompt is the PC flagship's, cut, and its copies are current."""

import hashlib
import json
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "util"))

import gen_offline_system_prompt as gen  # noqa: E402  pylint: disable=wrong-import-position


@pytest.fixture(name="pc", scope="module")
def _pc():
    return gen.pc_compact_prompt()


@pytest.fixture(name="offline", scope="module")
def _offline(pc):
    return gen.offline_prompt(pc)


def test_committed_files_are_current():
    assert gen.main(["--check"]) == 0, f"Run `{gen.FIX_COMMAND}` and commit the result."


def test_check_fails_on_a_stale_copy(tmp_path, monkeypatch, capsys):
    stale = tmp_path / "offlineSystemPrompt.gen.ts"
    stale.write_text("export const OFFLINE_SYSTEM_PROMPT = {};\n", encoding="utf-8")
    monkeypatch.setattr(gen, "TS_PATH", stale)
    assert gen.main(["--check"]) == 1
    assert gen.FIX_COMMAND in capsys.readouterr().err


def test_the_text_file_is_the_bytes_the_sha256_names(offline):
    raw = gen.TEXT_PATH.read_bytes()
    assert raw == offline.encode("utf-8")
    sha = hashlib.sha256(raw).hexdigest()
    assert f"sha256: '{sha}'" in gen.TS_PATH.read_text(encoding="utf-8")
    assert json.loads(gen.TOKENS_PATH.read_text(encoding="utf-8"))["sha256"] == sha


def test_every_kept_line_is_the_pc_prompt_word_for_word(pc, offline):
    pc_lines = set(pc.split("\n"))
    added = f"{gen.OFFLINE_LABEL} {gen.OFFLINE_WHERE}"
    for line in offline.split("\n"):
        if line and line != added:
            assert line in pc_lines, line
    assert added in offline.split("\n")
    assert "You are GAIA" in offline and "**WHO YOU ARE:**" in offline


def test_the_offline_line_never_invites_a_location_claim(offline):
    assert gen.WHERE_LABEL not in offline
    assert "never claim a place" in offline


def test_the_tool_memory_file_and_pc_parts_are_cut(offline):
    for marker in gen.CUT_PARAGRAPHS + gen.CUT_LINES:
        assert marker not in offline
    for pc_only in (str(Path.home()), "Home directory", "Never read config files"):
        assert pc_only not in offline


def test_a_reworded_pc_prompt_fails_loudly_instead_of_shipping_its_tool_rules(pc):
    reworded = pc.replace("- **YOUR TOOL ACTIONS:**", "- **TOOL ACTIONS YOU TOOK:**")
    with pytest.raises(gen.PromptDriftError, match="YOUR TOOL ACTIONS"):
        gen.offline_prompt(reworded)


def test_token_counts_measured_for_another_prompt_are_refused(tmp_path, offline):
    old = tmp_path / "tokens.json"
    old.write_text(
        json.dumps({"sha256": "0" * 64, "tokens": {m: 1 for m in gen.MODELS}}),
        encoding="utf-8",
    )
    with pytest.raises(gen.PromptDriftError, match="Measure it again"):
        gen.load_tokens(offline, old)


def test_every_offline_model_has_a_token_cost(offline):
    tokens = gen.load_tokens(offline)["tokens"]
    assert sorted(tokens) == sorted(gen.MODELS)
    assert all(n > 0 for n in tokens.values())
    for model, n in tokens.items():
        assert f"'{model}': {n}," in gen.TS_PATH.read_text(encoding="utf-8")
