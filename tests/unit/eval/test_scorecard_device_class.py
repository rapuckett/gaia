# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""Scorecards from different device classes or harnesses are never diffed."""

import json

import pytest

from gaia.eval.runner import ScorecardMismatchError, compare_scorecards

MODEL = "Qwen3.5-2B-GGUF"
JUDGE = "claude-opus-5"


def _card(path, harness=None, device_class=None):
    config = {"model": JUDGE, "agent_model": MODEL}
    if harness is not None:
        config["harness"] = harness
    if device_class is not None:
        config["device_class"] = device_class
    path.write_text(json.dumps({"config": config, "scenarios": []}))
    return path


def test_refuses_different_device_classes_and_names_both(tmp_path):
    base = _card(tmp_path / "a.json", "phone-offline", "iphone16promax")
    cur = _card(tmp_path / "b.json", "phone-offline", "iphone12")

    with pytest.raises(ScorecardMismatchError) as err:
        compare_scorecards(base, cur)

    assert "iphone16promax" in str(err.value) and "iphone12" in str(err.value)
    assert "device class" in str(err.value)


def test_refuses_a_current_run_that_records_no_device_class(tmp_path):
    base = _card(tmp_path / "a.json", "phone-offline", "iphone16promax")
    cur = _card(tmp_path / "b.json", "phone-offline")

    with pytest.raises(ScorecardMismatchError, match="used 'pc'"):
        compare_scorecards(base, cur)


def test_refuses_different_harnesses_and_names_both(tmp_path):
    base = _card(tmp_path / "a.json", "phone-offline", "iphone16promax")
    cur = _card(tmp_path / "b.json", "gaiacpp", "iphone16promax")

    with pytest.raises(ScorecardMismatchError) as err:
        compare_scorecards(base, cur)

    assert "phone-offline" in str(err.value) and "gaiacpp" in str(err.value)


def test_same_device_class_and_harness_compare(tmp_path):
    base = _card(tmp_path / "a.json", "phone-offline", "iphone16promax")
    cur = _card(tmp_path / "b.json", "phone-offline", "iphone16promax")

    assert compare_scorecards(base, cur)["regressed"] == []


def test_legacy_pc_scorecards_without_either_field_still_compare(tmp_path):
    base = _card(tmp_path / "a.json")
    cur = _card(tmp_path / "b.json")

    assert compare_scorecards(base, cur)["regressed"] == []


def test_phone_scorecard_against_a_legacy_pc_baseline_is_refused(tmp_path):
    base = _card(tmp_path / "a.json")
    cur = _card(tmp_path / "b.json", device_class="iphone16promax")

    with pytest.raises(ScorecardMismatchError) as err:
        compare_scorecards(base, cur)

    assert "iphone16promax" in str(err.value) and "PC scorecard" in str(err.value)


def test_baseline_meta_device_class_outranks_the_scorecard(tmp_path):
    base_dir = tmp_path / "baseline"
    base_dir.mkdir()
    (base_dir / "meta.json").write_text(
        json.dumps(
            {
                "model": MODEL,
                "eval_model": JUDGE,
                "harness": "phone-offline",
                "device_class": "iphone16promax",
            }
        )
    )
    base = _card(base_dir / "scorecard_offline.json")
    cur = _card(tmp_path / "b.json", "phone-offline", "iphone12")

    with pytest.raises(ScorecardMismatchError, match="iphone16promax"):
        compare_scorecards(base, cur)
