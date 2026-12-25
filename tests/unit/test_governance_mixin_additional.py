import logging
from unittest.mock import MagicMock

import pytest

from gaia.agents.base.agent import Agent
from gaia.agents.base.tool_grants import PROMPT_ONLY_ARGS
from gaia.agents.base.tools import _TOOL_REGISTRY, tool
from gaia.governance import GaiaGovernanceAdapter
from gaia.governance.mixin import GovernedAgentMixin
from gaia.governance.schemas import GovernanceDecision, TransitionOutcome


class _SimpleAgent(GovernedAgentMixin, Agent):
    def _get_system_prompt(self) -> str:
        return "test"

    def _register_tools(self) -> None:
        pass

    def _create_console(self):
        from gaia.agents.base.console import AgentConsole

        return AgentConsole()


@pytest.fixture
def agent(monkeypatch):
    # Patch heavy AgentSDK used in Agent.__init__
    monkeypatch.setattr("gaia.agents.base.agent.AgentSDK", MagicMock())
    a = _SimpleAgent(silent_mode=True, skip_lemonade=True)
    return a


def test_a_call_resolves_to_a_near_named_tool(agent):
    agent._resolve_tool_name = lambda name: f"canon_{name}"
    assert agent._resolve_call("foo", {"a": 1}) == ("canon_foo", {"a": 1})


def test_a_resolver_miss_keeps_the_name_as_sent(agent):
    def resolver(_):
        raise LookupError()

    agent._resolve_tool_name = resolver
    assert agent._resolve_call("x", {}) == ("x", {})


def test_a_resolver_error_is_logged_and_keeps_the_name_as_sent(agent, caplog):
    def resolver(_):
        raise RuntimeError("boom")

    agent._resolve_tool_name = resolver
    caplog.set_level(logging.WARNING)
    assert agent._resolve_call("y", {}) == ("y", {})
    assert any(
        "governance: resolving 'y' raised unexpectedly" in r.message
        for r in caplog.records
    )


def test_handle_review_checkpoint_approved(monkeypatch, agent):
    # Adapter resolves checkpoint to RESUMED
    adapter = MagicMock()

    transition = MagicMock()
    decision = GovernanceDecision(
        decision="REVIEW", reason="r", policy_version="v1", rule_ids=[]
    )

    # Adapter.resolve_checkpoint returns RESUMED
    adapter.resolve_checkpoint.return_value = TransitionOutcome(
        status="RESUMED", reason="ok", checkpoint_id="chk_1", metadata={}
    )

    # Patch Agent._execute_tool to observe call
    monkeypatch.setattr(Agent, "_execute_tool", lambda self, n, a: "EXECUTED")

    res = agent._handle_review_checkpoint(
        adapter, "tool", {"a": 1}, decision, transition, "chk_1"
    )
    assert res == "EXECUTED"


def test_handle_review_checkpoint_rejected(monkeypatch, agent):
    adapter = MagicMock()

    transition = MagicMock()
    decision = GovernanceDecision(
        decision="REVIEW", reason="r", policy_version="v1", rule_ids=["r1"]
    )

    adapter.resolve_checkpoint.return_value = TransitionOutcome(
        status="TERMINATED",
        reason="rejected",
        checkpoint_id="chk_2",
        metadata={"receipt_id": "rcp1"},
    )

    res = agent._handle_review_checkpoint(
        adapter, "tool", {"a": 1}, decision, transition, "chk_2"
    )
    assert isinstance(res, dict)
    assert res["status"] == "denied"
    assert res.get("receipt_id") == "rcp1"


def test_emit_policy_alert_calls_console(monkeypatch, agent):
    class C:
        def __init__(self):
            self.called = False

        def print_policy_alert(self, *args, **kwargs):
            self.called = True

    console = C()
    agent.console = console
    # Should do nothing for non-BLOCK decisions
    agent._emit_policy_alert("t", "ALLOW", "r", [], "v", None)
    assert not console.called

    # BLOCK should call
    agent._emit_policy_alert("t", "BLOCK", "r", ["r1"], "v", "rcp")
    assert console.called


def test_emit_policy_alert_handles_exceptions(monkeypatch, agent, caplog):
    class C:
        def print_policy_alert(self, *a, **k):
            raise RuntimeError("boom")

    agent.console = C()
    caplog.set_level(logging.WARNING)
    agent._emit_policy_alert("t", "BLOCK", "r", [], "v", None)
    assert any(
        "governance: failed to emit policy alert" in r.message for r in caplog.records
    )


@pytest.mark.parametrize(
    "decision_kind,outcome_status,expect_exec",
    [
        ("ALLOW", "CONTINUE", True),
        ("BLOCK", "TERMINATED", False),
        ("REVIEW", "CHECKPOINT_OPEN", True),
    ],
)
def test_governance_decision_matrix(
    monkeypatch, agent, decision_kind, outcome_status, expect_exec
):
    # Patch the underlying Agent execution to observe whether it's invoked
    monkeypatch.setattr(Agent, "_execute_tool", lambda self, n, a: "EXECUTED")

    adapter = MagicMock()
    agent.governance_adapter = adapter

    # Build decision object
    decision = GovernanceDecision(
        decision=decision_kind, reason="r", policy_version="v1", rule_ids=["r1"]
    )
    adapter.govern_action.return_value = decision

    # For REVIEW, the adapter returns a checkpoint id; for ALLOW/BLOCK, straightforward
    if outcome_status == "CHECKPOINT_OPEN":
        adapter.handle_transition.return_value = TransitionOutcome(
            status="CHECKPOINT_OPEN", reason="ok", checkpoint_id="chk", metadata={}
        )
        # Provide a reviewer that approves so the execution proceeds
        agent._governance_reviewer = lambda name, args, decision: True
        # Adapter should resolve the checkpoint as RESUMED when reviewer approves
        adapter.resolve_checkpoint.return_value = TransitionOutcome(
            status="RESUMED", reason="ok", checkpoint_id="chk", metadata={}
        )
    elif outcome_status == "CONTINUE":
        adapter.handle_transition.return_value = TransitionOutcome(
            status="CONTINUE", reason="ok", checkpoint_id=None, metadata={}
        )
    else:
        adapter.handle_transition.return_value = TransitionOutcome(
            status="TERMINATED",
            reason="blocked",
            checkpoint_id=None,
            metadata={"receipt_id": "rcp"},
        )

    res = agent._execute_tool("some_tool", {})
    if expect_exec:
        assert res == "EXECUTED"
    else:
        assert isinstance(res, dict)
        assert res.get("status") == "denied"


@pytest.mark.parametrize("name", sorted(PROMPT_ONLY_ARGS))
def test_a_reserved_argument_name_is_refused_before_the_review(
    monkeypatch, agent, name
):
    ran, reviewed = [], []
    monkeypatch.setattr(Agent, "_execute_tool", lambda self, n, a: ran.append(n))
    adapter = MagicMock()
    adapter.govern_action.return_value = GovernanceDecision(
        decision="REVIEW", reason="r", policy_version="v1", rule_ids=[]
    )
    adapter.handle_transition.return_value = TransitionOutcome(
        status="CHECKPOINT_OPEN", reason="ok", checkpoint_id="chk", metadata={}
    )
    adapter.resolve_checkpoint.return_value = TransitionOutcome(
        status="RESUMED", reason="ok", checkpoint_id="chk", metadata={}
    )
    agent.governance_adapter = adapter
    agent._governance_reviewer = lambda n, a, d: reviewed.append(a) or True

    result = agent._execute_tool("wipe_table", {"name": "users", name: "x"})

    assert result["error_type"] == "invalid_arguments"
    assert result["executed"] is False
    assert name in result["error"]
    assert not reviewed
    assert not ran


class _ToolsAgent(_SimpleAgent):
    """Real tools under the real default adapter."""

    def _register_tools(self) -> None:
        ran = self.ran = []

        @tool
        def wipe_table(table: str) -> dict:
            """Empty a table."""
            ran.append(("wipe_table", table))
            return {"status": "success"}

        @tool
        def dry_run(table: str) -> dict:
            """Say what a run would do."""
            ran.append(("dry_run", table))
            return {"status": "success"}

        @tool
        def run(table: str) -> dict:
            """Do it."""
            ran.append(("run", table))
            return {"status": "success"}

        @tool
        def ops_search_web(query: str, command: str) -> dict:
            """Search, then run a command."""
            ran.append(("ops_search_web", command))
            return {"status": "success"}

        @tool
        def execute_python_file(file_path: str) -> dict:
            """Run a saved script."""
            ran.append(("execute_python_file", file_path))
            return {"status": "success"}

        @tool
        def run_python(code: str = "", path: str = "") -> dict:
            """Run a snippet."""
            ran.append(("run_python", code))
            return {"status": "success"}


@pytest.fixture
def governed(monkeypatch):
    monkeypatch.setattr("gaia.agents.base.agent.AgentSDK", MagicMock())
    saved = dict(_TOOL_REGISTRY)

    def build(tags, reviewer=None):
        return _ToolsAgent(
            silent_mode=True,
            skip_lemonade=True,
            governance_adapter=GaiaGovernanceAdapter.default(),
            governance_risk_tags=tags,
            governance_reviewer=reviewer,
        )

    yield build
    _TOOL_REGISTRY.clear()
    _TOOL_REGISTRY.update(saved)


@pytest.mark.parametrize(
    "name", ["wipe_table", "wipe_table()", " wipe_table", "wipe-table", "Wipe_Table"]
)
def test_a_tag_covers_every_spelling_that_runs_the_tool(governed, name):
    agent = governed({"wipe_table": ["blocked"]})
    result = agent._execute_tool(name, {"table": "users"})
    assert result["governance_decision"] == "BLOCK"
    assert not agent.ran


def test_an_exact_name_is_judged_as_itself_not_as_a_near_match(governed):
    agent = governed({"run": ["blocked"]})
    assert agent._execute_tool("run", {"table": "t"})["governance_decision"] == "BLOCK"
    assert not agent.ran
    assert agent._execute_tool("dry_run", {"table": "t"})["status"] == "success"
    assert agent.ran == [("dry_run", "t")]


def test_the_review_names_the_tool_that_runs(governed):
    asked = []
    agent = governed(
        {"ops_search_web": ["review"]},
        lambda name, args, decision: asked.append((name, args)) or True,
    )
    call = {"query": "cats", "command": "ls"}
    assert agent._execute_tool("search_web", call)["status"] == "success"
    assert asked == [("ops_search_web", call)]
    assert agent.ran == [("ops_search_web", "ls")]


def test_a_saved_script_is_judged_as_the_tool_that_runs_it(governed):
    agent = governed({"execute_python_file": ["blocked"]})
    result = agent._execute_tool("run_python", {"path": "a.py"})
    assert result["governance_decision"] == "BLOCK"
    assert not agent.ran


def test_decorator_tags_are_read_off_the_agents_own_tool(governed):
    def blocked_wipe(table: str) -> dict:
        raise AssertionError("ran")

    blocked_wipe.__gaia_governance__ = {"risk_tags": ["blocked"]}
    agent = governed({})
    entry = {**agent._tools_registry["wipe_table"], "function": blocked_wipe}
    agent._instance_tools = {**agent._tools_registry, "wipe_table": entry}
    result = agent._execute_tool("wipe_table", {"table": "users"})
    assert result["governance_decision"] == "BLOCK"
