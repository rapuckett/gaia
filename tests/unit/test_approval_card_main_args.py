# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The approval card's main argument for a tool is one the tool takes."""

import ast
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CORE = ROOT / "src/gaia/apps/webui/src/utils/permissionPrompts.core.ts"


def _main_args():
    source = CORE.read_text(encoding="utf-8")
    table = source.split("const MAIN_ARGS", 1)[1].split("as Array<", 1)[0]
    rows = re.findall(r"\[\[([^\]]*)\], \[([^\]]*)\]\]", table)
    return {
        tool: re.findall(r"'([^']+)'", args)
        for args, tools in rows
        for tool in re.findall(r"'([^']+)'", tools)
    }


def _python_tools():
    tools = {}
    for folder in ("src/gaia", "hub/agents/gaia/python/gaiapy"):
        for path in (ROOT / folder).rglob("*.py"):
            text = path.read_text(encoding="utf-8")
            if "@tool" not in text:
                continue
            for node in ast.walk(ast.parse(text)):
                if isinstance(node, ast.FunctionDef) and any(
                    getattr(getattr(d, "func", d), "id", "") == "tool"
                    for d in node.decorator_list
                ):
                    tools[node.name] = {a.arg for a in node.args.args}
    return tools


def test_the_main_argument_is_a_parameter_of_the_tool():
    main_args, tools = _main_args(), _python_tools()
    shared = main_args.keys() & tools.keys()
    assert {"write_file", "run_shell_command", "browser_open"} <= shared
    wrong = {
        tool: main_args[tool]
        for tool in shared
        if main_args[tool] != ["_site"] and not tools[tool] & set(main_args[tool])
    }
    assert not wrong
