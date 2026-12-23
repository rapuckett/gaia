"""A spoken turn on a local thinking model answers with thinking off; typed turns are unchanged."""

from types import SimpleNamespace

import pytest

from gaia.agents.base.agent import Agent
from gaia.llm.lemonade_client import (
    LARGE_DEFAULT_MODEL_NAME,
    TINY_DEFAULT_MODEL_NAME,
)


class _Agent(Agent):
    def _register_tools(self):
        pass


def _agent(model, reply_style):
    agent = object.__new__(_Agent)
    agent.chat = SimpleNamespace(effective_model=model)
    agent._thinking_cut_off = False
    agent._thinking_cut_offs = 0
    agent._first_reply_done = False
    agent.max_output_tokens = 8192
    agent._time_capped_output_tokens = lambda cap: cap
    agent.reply_style = reply_style
    return agent


def test_a_spoken_turn_on_qwen4_runs_every_call_with_thinking_off():
    agent = _agent(LARGE_DEFAULT_MODEL_NAME, "voice")
    for _ in range(3):
        assert agent._reasoning_request_kwargs() == {
            "chat_template_kwargs": {"enable_thinking": False}
        }


def test_a_spoken_turn_drops_a_chosen_effort_beside_the_switch():
    agent = _agent(LARGE_DEFAULT_MODEL_NAME, "voice")
    agent.reasoning_effort_kwargs = lambda: {
        "chat_template_kwargs": {"reasoning_effort": "high"}
    }
    assert agent._reasoning_request_kwargs() == {
        "chat_template_kwargs": {"enable_thinking": False}
    }


def test_a_typed_turn_on_qwen4_keeps_its_thinking():
    agent = _agent(LARGE_DEFAULT_MODEL_NAME, "text")
    assert agent._reasoning_request_kwargs() == {}


def test_the_2b_skips_its_first_reply_think_on_a_spoken_turn():
    agent = _agent(TINY_DEFAULT_MODEL_NAME, "voice")
    assert agent._max_output_tokens() == 8192
    assert agent._reasoning_request_kwargs() == {
        "chat_template_kwargs": {"enable_thinking": False}
    }


@pytest.mark.parametrize("model", ["Gemma-4-E4B-it-GGUF", "amd.DeepSeek-V4.1-Flash"])
def test_a_spoken_turn_leaves_models_without_a_local_switch_alone(model):
    agent = _agent(model, "voice")
    assert agent._reasoning_request_kwargs() == {}
