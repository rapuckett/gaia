# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""gaiacpp refuses the same reserved argument names as the Python agent."""

import re
from pathlib import Path

from gaia.agents.base.tool_grants import PROMPT_ONLY_ARGS

REPO_ROOT = Path(__file__).resolve().parents[2]
CPP_NAMES = REPO_ROOT / "cpp" / "src" / "reserved_args.inc"


def test_the_cpp_list_matches_python():
    names = re.findall(
        r'^"([^"]+)",$', CPP_NAMES.read_text(encoding="utf-8"), re.MULTILINE
    )
    assert names == sorted(PROMPT_ONLY_ARGS), (
        "cpp/src/reserved_args.inc and PROMPT_ONLY_ARGS in "
        "src/gaia/agents/base/tool_grants.py differ; mirror the change in the "
        "same commit"
    )
