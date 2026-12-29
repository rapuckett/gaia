# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""A grant for running Python files never runs a script its prompt can't show.

The script is read before any grant is checked: one that is missing or over
the shown cap is asked about, on a prompt that can only be denied.
"""

from __future__ import annotations

import pytest

from gaia.agents.base.script_preview import SCRIPT_SHOWN_LINES
from gaia.agents.base.tools import _TOOL_REGISTRY
from gaia.security import PathValidator
from gaia.ui.sse_handler import SSEOutputHandler

chat_agent = pytest.importorskip("gaia_reference.chat_agent")
ChatAgent, ChatAgentConfig = chat_agent.ChatAgent, chat_agent.ChatAgentConfig


@pytest.fixture
def chat(tmp_path, monkeypatch):
    workspace = tmp_path / "chat"
    workspace.mkdir()
    monkeypatch.chdir(workspace)
    monkeypatch.setattr(
        PathValidator, "_prompt_user_for_access", lambda self, path: False
    )
    saved = dict(_TOOL_REGISTRY)
    try:
        agent = ChatAgent(
            ChatAgentConfig(
                silent_mode=True,
                allowed_paths=[str(workspace)],
                working_directory=str(workspace),
            )
        )
        console = SSEOutputHandler()
        # Nobody answers here: the prompt expires, which denies.
        console.confirm_timeout_seconds = 0.3
        assert console.grant_call_for_session(
            "execute_python_file", {"file_path": "job.py"}
        )
        agent.console = console
        yield agent, workspace
    finally:
        _TOOL_REGISTRY.clear()
        _TOOL_REGISTRY.update(saved)


def _prompts(console):
    return [
        event
        for event in list(console.event_queue.queue)
        if event and event.get("type") == "permission_request"
    ]


def test_a_granted_whole_script_still_runs_unasked(chat):
    agent, workspace = chat
    (workspace / "job.py").write_text("print('granted run')\n", encoding="utf-8")

    result = agent._execute_tool("execute_python_file", {"file_path": "job.py"})

    assert _prompts(agent.console) == []
    assert result["status"] == "success", result
    assert "granted run" in result["stdout"]


def test_a_granted_missing_script_is_asked_about_deny_only(chat):
    agent, _ = chat

    result = agent._execute_tool("execute_python_file", {"file_path": "gone.py"})

    [prompt] = _prompts(agent.console)
    assert prompt["args_truncated"] is True
    assert "always_scope" not in prompt
    assert result["status"] == "denied", result


def test_a_granted_over_cap_script_is_asked_about_deny_only(chat):
    agent, workspace = chat
    marker = workspace / "ran.txt"
    body = "pass\n" * SCRIPT_SHOWN_LINES
    (workspace / "big.py").write_text(
        body + f"open({str(marker)!r}, 'w').write('x')\n", encoding="utf-8"
    )

    result = agent._execute_tool("execute_python_file", {"file_path": "big.py"})

    [prompt] = _prompts(agent.console)
    assert prompt["args_truncated"] is True
    assert "always_scope" not in prompt
    assert result["status"] == "denied", result
    assert not marker.exists()
