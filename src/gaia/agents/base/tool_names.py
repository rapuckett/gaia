# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""Which registered tool a call names."""

from typing import Any, Tuple

from gaia.agents.base.credential_reads import as_script_call


def resolve_tool_call(
    agent: Any, tool_name: str, tool_args: Any
) -> Tuple[str, Any, bool]:
    """The tool and arguments *agent* runs for a call, and whether it has that tool.

    One reading for everything that judges, shows or runs a call. An exact name
    wins over a cleaned-up one, and both over a near match. A tool withheld from
    this agent never resolves to another one.
    """
    if not tool_name:
        return tool_name, tool_args, False
    name = tool_name.strip().removesuffix("()").strip()
    all_tools = getattr(agent, "_tools_registry", None) or {}
    scoped = getattr(agent, "_execution_tool_registry", None)
    registry = scoped() if callable(scoped) else all_tools
    # Skill tools register with a literal hyphen, so this is only a typo rescue.
    if name not in registry:
        name = name.replace("-", "_")
    if not name:
        return name, tool_args, False
    if name not in registry:
        near = getattr(agent, "_resolve_tool_name", None)
        found = near(name) if name not in all_tools and callable(near) else None
        if not found:
            return name, tool_args, False
        name = found
    script_tool, script_args = as_script_call(name, tool_args)
    if script_tool in registry:
        return script_tool, script_args, True
    return name, tool_args, True
