# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The reply clean-up stays quick on long blank runs and strips what it did."""

import random
import re
import time

import pytest

from gaia.ui import sse_handler as sse

# The patterns as they were applied whole, before they were made linear.
PLAIN = {
    "strip_tool_call_json": sse._TOOL_CALL_JSON_SUB_RE,
    "strip_thought_json": re.compile(r'\s*\{\s*"thought"\s*:\s*"[^"]*"[^}]*\}\s*'),
    "strip_answer_json": re.compile(
        r'\s*\{\s*"answer"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}', re.DOTALL
    ),
    "strip_rag_result_json": re.compile(
        r'[}\s`]*\{[^{}]*"chunks"\s*:\s*\[[\s\S]*?\][^{}]*\}[}\s`]*', re.DOTALL
    ),
    "dangling_fence": re.compile(r"[\n\s]*`{3,}\s*$"),
}
OLD_TOOL_CALL_MATCH = re.compile(
    r'^\s*\{.*["\s]*tool["\s]*:\s*"[^"]+"\s*,\s*["\s]*tool_args["\s]*:\s*\{.*\}\s*\}\s*$',
    re.DOTALL,
)
OLD_ANSWER_SEARCH = re.compile(r'\s*\{\s*"answer"\s*:\s*"', re.DOTALL)
OLD_STRAY = re.compile(
    rf"<\s*/?\s*{sse._BAR}\s*DSML\s*{sse._BAR}[^>\n]{{0,80}}>"
    rf"|<{sse._BAR}tool{sse._SEP}(?:calls?{sse._SEP}(?:begin|end)|sep){sse._BAR}>"
)

PARTS = [
    '{"tool": "x", "tool_args": {"a": 1}}',
    '{"thought": "t"}',
    '{"thought": "t", "goal": "g"}',
    '{"answer": "a \\" b"}',
    '{"chunks": [{"text": "c"}], "scores": [1]}',
    '{"status": "ok", "chunks": []}',
    '{"tool": "x", "tool_args": {',
    '{"thought": "',
    '{"answer": "',
    '{"chunks": [',
    "{",
    "}",
    "}}}",
    "`",
    "```",
    "word",
    '"',
    ",",
    ":",
    "tool",
    "tool_args",
    "<",
    "/",
    "|",
    "｜",
    "DSML",
    "<|DSML|",
    ">",
    " ",
    " " * 40,
    "\n",
    "\n\n\n",
    "\t",
    "\u00a0",
    "\u2028",
    "\x1c",
]


def _mixes():
    rng = random.Random(1234)
    for _ in range(6000):
        yield "".join(rng.choice(PARTS) for _ in range(rng.randint(1, 12)))
    for blank in ("", " ", "\n\n"):
        yield blank.join(("<|DSML|", " x>", "</ | DSML | y>"))


def _new(name, text):
    if name == "dangling_fence":
        return sse._cut_matches(sse._DANGLING_FENCE_RE, text)
    return getattr(sse, name)(text)


@pytest.mark.parametrize("name", sorted(PLAIN))
def test_strips_exactly_what_the_plain_pattern_did(name):
    changed = 0
    for text in _mixes():
        expected = PLAIN[name].sub("", text)
        changed += expected != text
        assert _new(name, text) == expected, repr(text)
    assert changed > 100, "the mixes hardly exercise this pattern"


def test_yes_or_no_patterns_answer_as_before():
    # Mixes that open like an envelope, so the tool-call match can succeed.
    texts = list(_mixes())
    texts += ['{"thought": "t", ' + t + ', "tool_args": {}}' for t in texts[:2000]]
    texts += ['{"tool": "x",' + t + '"tool_args": {}}' for t in texts[:2000]]
    assert any(OLD_TOOL_CALL_MATCH.match(t) for t in texts)
    assert any(OLD_STRAY.search(t) for t in texts)
    for text in texts:
        assert bool(sse._TOOL_CALL_JSON_RE.match(text)) == bool(
            OLD_TOOL_CALL_MATCH.match(text)
        ), repr(text)
        assert bool(sse._ANSWER_JSON_RE.search(text)) == bool(
            OLD_ANSWER_SEARCH.search(text)
        ), repr(text)
        assert [m.span() for m in sse._MARKUP_STRAY_RE.finditer(text)] == [
            m.span() for m in OLD_STRAY.finditer(text)
        ], repr(text)


def test_the_verification_line_is_recognized_as_before():
    old = re.compile(r"\s*[*_~`]*\s*(?:un|partially )?verified\s*[*_~`]*\s*[—–-]")
    rng = random.Random(1234)
    parts = [
        "*",
        "_",
        "**",
        "`",
        " ",
        "   ",
        "\t",
        "un",
        "partially ",
        "verified",
        "—",
        "x",
    ]
    found = 0
    for _ in range(6000):
        tail = "".join(rng.choice(parts) for _ in range(rng.randint(1, 8)))
        expected = bool(old.match(tail))
        found += expected
        assert sse.split_verification_scope(f"Verification:{tail}")[0] == (
            "" if expected else f"Verification:{tail}"
        ), repr(tail)
    assert found > 100


def test_cleaning_a_whole_reply_is_quick_on_long_runs_of_blanks():
    # The pattern-per-run code took minutes at this size.
    blanks = " " * 100_000
    breaks = "\n" * 100_000
    text = f"a{blanks}b{breaks}```\nc\n```{blanks}<{blanks}d" + '{"thought": "t"}'
    handler = sse.SSEOutputHandler()
    started = time.perf_counter()
    stored = sse.clean_reply_text(text)
    handler.print_final_answer(text)
    handler.print_final_answer(f"Verification: unverified{blanks}b")
    for unfinished in ('{"tool": "x",' + blanks + "}", "{" + blanks + "}"):
        assert not sse._TOOL_CALL_JSON_RE.match(unfinished)
    assert not sse._ANSWER_JSON_RE.search(f"a{blanks}b")
    assert time.perf_counter() - started < 5
    assert stored.startswith("a") and stored.endswith("d")
