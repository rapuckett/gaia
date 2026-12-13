# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Every tool either harness registers needs a ``tool.<name>.action`` phrase.

Without one the Agent UI and the phone app show the raw tool name in a tool
step and in permission prompts. This is a static scan of both harnesses'
sources, so it needs no optional dependency and no built binary:

- gaiacpp: a ``ToolInfo <var>;`` declaration followed by ``<var>.name = "x";``
  under ``cpp/src`` and ``cpp/agents`` (MCP tools take a runtime ``mcp_`` name
  and have a generic label).
- gaiapy: a function decorated ``@tool`` / ``@tool(...)``; its name is the
  function name (the decorator has no ``name=`` override).
"""

import ast
import re
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[2]
_EN = _ROOT / "src/gaia/apps/webui/src/i18n/locales/en.ts"

_CPP_ROOTS = ("cpp/src", "cpp/agents")
_PY_ROOTS = (
    "src/gaia/agents",
    "src/gaia/database",
    "src/gaia/sd",
    "src/gaia/vlm",
    "hub/agents/gaia/python",
    "hub/skills",
)
_NOT_SOURCE_PARTS = {"tests", "test", "fixtures", "node_modules", "__pycache__"}

# Tools that never show in a tool step. Keep this short: label the tool instead.
_ALLOWED_WITHOUT_PHRASE = {
    # Internal plumbing: the agent loop calls it, the UI draws its own plan card.
    "update_plan": "plan updates render as the plan card, not a tool step",
}


def _is_source(path: Path) -> bool:
    parts = set(path.relative_to(_ROOT).parts)
    return not parts & _NOT_SOURCE_PARTS and not path.name.startswith("test_")


def cpp_tools() -> dict[str, str]:
    """Tool name -> ``file:line`` of its ``<var>.name = "..."`` assignment."""
    found: dict[str, str] = {}
    for root in _CPP_ROOTS:
        for path in sorted((_ROOT / root).rglob("*.cpp")):
            if not _is_source(path):
                continue
            text = path.read_text(encoding="utf-8")
            for var in set(re.findall(r"\bToolInfo\s+(\w+)\s*;", text)):
                pattern = rf'\b{re.escape(var)}\.name\s*=\s*"([a-z0-9_]+)"\s*;'
                for m in re.finditer(pattern, text):
                    line = text.count("\n", 0, m.start()) + 1
                    found.setdefault(
                        m.group(1), f"{path.relative_to(_ROOT)}:{line}"
                    )
    return found


def _is_tool_decorator(node: ast.expr) -> bool:
    if isinstance(node, ast.Call):
        node = node.func
    if isinstance(node, ast.Name):
        return node.id == "tool"
    return isinstance(node, ast.Attribute) and node.attr == "tool"


def python_tools() -> dict[str, str]:
    """Tool name -> ``file:line`` of its ``@tool`` function."""
    found: dict[str, str] = {}
    for root in _PY_ROOTS:
        for path in sorted((_ROOT / root).rglob("*.py")):
            if not _is_source(path):
                continue
            if root == "hub/skills" and path.name != "tools.py":
                continue
            tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
            for node in ast.walk(tree):
                if isinstance(
                    node, (ast.FunctionDef, ast.AsyncFunctionDef)
                ) and any(_is_tool_decorator(d) for d in node.decorator_list):
                    found.setdefault(
                        node.name, f"{path.relative_to(_ROOT)}:{node.lineno}"
                    )
    return found


def _action_keys() -> set[str]:
    text = _EN.read_text(encoding="utf-8")
    return set(re.findall(r"'tool\.([A-Za-z0-9_]+)\.action'", text))


def test_scan_finds_the_tools():
    # A broken pattern must fail here, not pass by finding nothing.
    cpp, py = cpp_tools(), python_tools()
    assert len(cpp) >= 40, f"gaiacpp scan found only {len(cpp)} tools"
    assert len(py) >= 60, f"gaiapy scan found only {len(py)} tools"
    assert "file_read" in cpp and "read_file" in py


@pytest.mark.parametrize("harness", ["gaiacpp", "gaiapy"])
def test_every_registered_tool_has_an_action_phrase(harness):
    tools = cpp_tools() if harness == "gaiacpp" else python_tools()
    have = _action_keys()
    missing = {
        name: where
        for name, where in sorted(tools.items())
        if name not in have and name not in _ALLOWED_WITHOUT_PHRASE
    }
    assert not missing, (
        f"{len(missing)} {harness} tool(s) have no 'tool.<name>.action' key in "
        "src/gaia/apps/webui/src/i18n/locales/en.ts (add .done/.active/.action "
        "to all five catalogs, or allowlist an internal tool in this file):\n"
        + "\n".join(f"  {n}  ({w})" for n, w in missing.items())
    )


def test_allowlisted_tools_are_still_unlabeled():
    pointless = sorted(n for n in _ALLOWED_WITHOUT_PHRASE if n in _action_keys())
    assert not pointless, f"allowlisted but already labeled: {pointless}"
