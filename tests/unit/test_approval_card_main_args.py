# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The approval card's main argument for a tool is one the tool takes."""

import ast
import json
import re
from pathlib import Path

import yaml

from gaia.ui.sidecar.native_tools import as_flagship_call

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
    for folder in ("src/gaia", "hub/agents/gaia/python/gaia_reference"):
        for path in (ROOT / folder).rglob("*.py"):
            text = path.read_text(encoding="utf-8")
            if "@tool" not in text and "@file_tool" not in text:
                continue
            for node in ast.walk(ast.parse(text)):
                # file_tool registers through tool; see file_registration.py.
                if isinstance(node, ast.FunctionDef) and any(
                    getattr(getattr(d, "func", d), "id", "") in ("tool", "file_tool")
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


#: Tools whose card lists every argument, so they need no main one.
LISTS_EVERY_ARGUMENT = {
    "browser-pane/dev_server",
    "share_engineering_context",
    "append_engineering_context",
    "approve_engineering_code",
    "start_gaia_fix",
    "review_skill_suggestion",
    "dismiss_skill_suggestion",
    "undo_skill_changes",
    "slide-decks/build_deck",
    "slide-decks/build_deck_from_markdown",
    "slide-decks/add_slide",
    "slide-decks/update_slide",
    "slide-decks/export_slide_image",
    "slide-decks/update_deck_prefs",
    "report-from-sources/chart_into_workbook",
}


def _known_tools():
    """Tools the card has a main argument or a title for."""
    source = CORE.read_text(encoding="utf-8")
    titles = source.split("export const PLAIN_TITLES", 1)[1].split("\n};", 1)[0]
    titled = re.findall(r"^\s*'?([\w/-]+)'?: '", titles, re.M)
    constants = dict(re.findall(r"export const (\w+_TOOL) = '(\w+)'", source))
    return set(_main_args()) | set(titled) | set(constants.values())


def _cpp_tools():
    """``{name: (parameters, whether it can ask)}`` read from gaiacpp's sources."""
    tools = {}
    for folder in ("cpp/src", "cpp/agents/gaiacpp"):
        for path in (ROOT / folder).rglob("*.cpp"):
            text = path.read_text(encoding="utf-8")
            # Any name assignment ends the block before it, a computed one too.
            starts = list(re.finditer(r'\b\w+\.name = (?:"([a-z][a-z0-9_]*)";)?', text))
            for i, start in enumerate(starts):
                if not start.group(1):
                    continue
                end = starts[i + 1].start() if i + 1 < len(starts) else len(text)
                block = text[start.start() : end]
                params = re.findall(r'\{"(\w+)",\s*(?:gaia::)?ToolParamType::', block)
                asks = bool(
                    re.search(r"\.policy = (?:gaia::)?ToolPolicy::CONFIRM", block)
                )
                tools[start.group(1)] = (set(params), asks)
    return tools


def _tools_that_can_ask():
    from gaia.agents.base import tool_grants
    from gaia.agents.base.agent import TOOLS_REQUIRING_CONFIRMATION
    from gaia.agents.tools import browser_use_tools

    fixture = json.loads(
        (ROOT / "tests/fixtures/gaiacpp_tools.json").read_text(encoding="utf-8")
    )
    skills = set()
    for path in (ROOT / "hub/skills").rglob("SKILL.md"):
        meta = yaml.safe_load(path.read_text(encoding="utf-8").split("---", 2)[1])
        skills |= {
            f"{path.parent.name}/{entry['name']}"
            for entry in _tool_entries(meta)
            if entry.get("requires_confirmation")
        }
    agent = (ROOT / "hub/agents/gaia/python/gaia_reference/agent.py").read_text(
        encoding="utf-8"
    )
    own = agent.split("CONFIRMATION_REQUIRED_TOOLS", 1)[1].split("}", 1)[0]
    engineering = (
        ROOT / "hub/agents/gaia/python/gaia_reference/engineering_tools.py"
    ).read_text(encoding="utf-8")
    return {
        "TOOLS_REQUIRING_CONFIRMATION": set(TOOLS_REQUIRING_CONFIRMATION),
        "the flagship's own": set(re.findall(r'"(\w+)"', own)),
        "engineering": set(
            re.findall(r'_engineering_consent\(\s*"(\w+)"', engineering)
        ),
        "prompts of their own": {
            tool_grants.PATH_ACCESS_PROMPT_TOOL,
            tool_grants.PROJECT_TRUST_PROMPT_TOOL,
            tool_grants.SEND_IMAGE_PROMPT_TOOL,
            "download_file",
        },
        "browser": {"browser_login", "browser_eval", "browser-pane/dev_server"}
        | set(browser_use_tools._ACTING)
        | set(browser_use_tools._PANE_SITE_TOOLS),
        "private text": {"search_web", "search_documentation", "fetch_page"}
        | {"fetch_webpage", "browser_open", "browser_type"},
        "skills": skills,
        "gaiacpp's list": set(fixture["gated"]),
        "gaiacpp's sources": {n for n, (_, asks) in _cpp_tools().items() if asks},
    }


def _tool_entries(node):
    """Every ``{name: ...}`` mapping anywhere in a skill's front matter."""
    if isinstance(node, dict):
        if "name" in node and "description" in node:
            yield node
        for value in node.values():
            yield from _tool_entries(value)
    elif isinstance(node, list):
        for value in node:
            yield from _tool_entries(value)


def test_every_tool_that_can_ask_has_an_entry():
    known, sources = _known_tools(), _tools_that_can_ask()
    assert all(sources.values()), {k for k, v in sources.items() if not v}
    assert "browser-pane/browser_eval" in sources["skills"]
    assert "calendar/create_calendar_event" in sources["skills"]
    assert {"file_write", "remember"} <= sources["gaiacpp's sources"]
    missing = {
        source: left
        for source, tools in sources.items()
        if (
            left := {
                tool
                for tool in tools - LISTS_EVERY_ARGUMENT
                if tool.removeprefix("browser-pane/") not in known
            }
        )
    }
    assert not missing, f"add these to MAIN_ARGS or PLAIN_TITLES: {missing}"


def test_a_tool_whose_card_lists_everything_has_no_main_argument():
    bare = {tool.removeprefix("browser-pane/") for tool in LISTS_EVERY_ARGUMENT}
    assert not (LISTS_EVERY_ARGUMENT | bare) & set(_main_args())


def test_the_main_argument_is_a_parameter_of_the_gaiacpp_tool():
    main_args, checked, wrong = _main_args(), set(), {}
    for tool, (params, _) in _cpp_tools().items():
        name, shown = as_flagship_call(tool, dict.fromkeys(params, "x"))
        if not params or name not in main_args or main_args[name] == ["_site"]:
            continue
        checked.add(tool)
        if not set(shown) & set(main_args[name]):
            wrong[tool] = main_args[name]
    assert {"file_write", "file_edit", "bash_execute", "web_fetch"} <= checked
    assert not wrong


def test_every_tool_that_saves_a_file_has_a_preview():
    change = CORE.with_name("permissionChange.core.ts")
    source = change.read_text(encoding="utf-8")
    table = {
        kind: set(
            re.findall(
                r"'(\w+)'", source.split(f"const {kind}_TOOLS", 1)[1].split("]")[0]
            )
        )
        for kind in ("EDIT", "WRITE")
    }
    asks = set().union(*_tools_that_can_ask().values())
    params = {
        tool: set(as_flagship_call(tool, dict.fromkeys(names, "x"))[1])
        for tool, names in {
            **_python_tools(),
            **{tool: names for tool, (names, _) in _cpp_tools().items()},
        }.items()
        if tool in asks
    }
    edits = {t for t, p in params.items() if {"old_content", "new_content"} <= p}
    writes = {
        t for t, p in params.items() if "content" in p and p & {"file_path", "path"}
    }
    assert {"edit_file", "file_edit"} <= edits
    assert {"write_file", "file_write"} <= writes
    assert edits <= table["EDIT"]
    assert writes <= table["WRITE"]
