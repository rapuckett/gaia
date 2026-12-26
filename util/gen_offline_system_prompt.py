# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Generate the phone's offline system prompt from the flagship's compact-tier prompt.

The phone's offline chat runs a model with no tools, files, memory or internet.
Its system prompt is the PC flagship's (``ChatAgent._get_system_prompt``,
rendered for a compact-tier model), with every part about tools, documents,
memory, files and the PC's environment cut, plus one line saying where the
session runs. Nothing is retyped: the kept text is the PC's, so a change to the
PC persona reaches the phone on the next regeneration, and a reworded line this
generator cuts fails it loudly.

Outputs (all committed):

* ``eval/phone/offline_system_prompt.gen.txt``: the prompt, exactly the bytes
  whose sha256 the run records carry (no trailing newline).
* ``src/gaia/apps/mobile/src/features/offline/offlineSystemPrompt.gen.ts``: the
  same text for the phone, with its sha256 and token cost per model.

The token cost is measured with each model's own tokenizer and kept in
``eval/phone/offline_system_prompt.tokens.json``, keyed by the prompt's sha256.
It counts the system turn as both engines render it (ChatML:
``<|im_start|>system\\n{prompt}<|im_end|>\\n``). A changed prompt fails the check
until it is measured again.

Usage::

    # Regenerate (reuses the token counts while the prompt is unchanged):
    python util/gen_offline_system_prompt.py

    # Measure the token cost again, with each model's tokenizer.json:
    python util/gen_offline_system_prompt.py \\
        --tokenizer qwen4-35b-a3b=/path/to/Qwen4/tokenizer.json \\
        --tokenizer qwen3.5-2b-q4=/path/to/Qwen3.5-2B/tokenizer.json

    # Drift check: non-zero exit if a committed file is stale:
    python util/gen_offline_system_prompt.py --check
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import types
from pathlib import Path
from typing import Dict, List, Optional, Sequence
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[1]
TEXT_PATH = REPO_ROOT / "eval" / "phone" / "offline_system_prompt.gen.txt"
TOKENS_PATH = REPO_ROOT / "eval" / "phone" / "offline_system_prompt.tokens.json"
TS_PATH = (
    REPO_ROOT
    / "src"
    / "gaia"
    / "apps"
    / "mobile"
    / "src"
    / "features"
    / "offline"
    / "offlineSystemPrompt.gen.ts"
)
FIX_COMMAND = "python util/gen_offline_system_prompt.py"


def _shown(path: Path) -> str:
    """The path from the repo root when it is inside it."""
    return (
        str(path.relative_to(REPO_ROOT))
        if path.is_relative_to(REPO_ROOT)
        else str(path)
    )


#: The offline models, by the id the phone's engine loads (OfflineModelId).
MODELS = ("qwen4-35b-a3b", "qwen3.5-2b-q4")

#: Paragraphs cut whole, by their opening label: the PC's machine and the PC's tools.
CUT_PARAGRAPHS = ("**ENVIRONMENT:**", "**LOCKED FILES:**", "**NOT ON THIS MODEL:**")
#: The PC's "where this session is processed" paragraph, replaced whole with
#: OFFLINE_LABEL and OFFLINE_WHERE: a small model read "WHERE" as its own location.
WHERE_LABEL = "**WHERE THIS SESSION IS PROCESSED:**"
OFFLINE_LABEL = "**THIS CHAT:**"
#: Present only on a PC that withholds speech output; cut when it is there.
OPTIONAL_CUT_PARAGRAPHS = ("**NO SPEECH OUTPUT ON THIS PC:**",)
#: Bullets cut by their opening text: memory, tool calls and tool output.
CUT_LINES = (
    "- **PREFER MEMORY OVER GENERIC**",
    "- **YOUR TOOL ACTIONS:**",
    "- Output planning text before a tool call",
    "- End a turn with only a planning statement and no answer or tool call.",
    "- Output tool-call syntax as text",
)
#: The one line the phone adds: what this session is, in place of the PC's.
OFFLINE_WHERE = (
    "On the user's phone, offline. No internet, no tools, no files, and no memory "
    "beyond this chat: you can only talk. Asked for anything else, say so plainly "
    "and offer what you can do in the chat. You don't know where the user or the "
    "phone is, so never claim a place."
)


class PromptDriftError(RuntimeError):
    """The PC prompt no longer has a part this generator cuts or replaces."""


def _stub_agent():
    """The attributes ``_get_system_prompt`` reads, for a small model on the chat profile.

    The chat profile renders only the prompt every profile shares; each
    profile's extra blocks are tool blocks, which the phone has no use for.
    """
    from gaia.agents.base.offered_tools import ModelFeatures

    # A small model with pictures and email not offered: the PC's smallest prompt.
    small = ModelFeatures(not_offered=frozenset({"pictures", "email"}), small=True)

    from gaia.llm.inference_location import InferenceLocation

    location = InferenceLocation("lemonade", "", remote=False)
    return types.SimpleNamespace(
        config=types.SimpleNamespace(prompt_profile="chat"),
        model_features=small,
        _tools_registry={},
        _inference_location=lambda: location,
        _offers_sending_email=lambda: False,
        _offers_image_generation=lambda: False,
        _thin_tool_schemas=lambda: False,
        _uses_native_tool_calls=lambda: True,
        _has_step_list=lambda spec: False,
    )


def pc_compact_prompt() -> str:
    """The flagship's system prompt for a small model, with no PC-specific withholds."""
    import gaia_reference.chat_agent as chat_agent

    # Speech output depends on the PC it runs on; the phone has none either way.
    with mock.patch.object(chat_agent, "platform_withheld_prompt", lambda: ""):
        return chat_agent.ChatAgent._get_system_prompt(_stub_agent())


def _paragraphs(text: str) -> List[str]:
    return [p.strip("\n") for p in text.split("\n\n") if p.strip()]


def offline_prompt(pc_prompt: Optional[str] = None) -> str:
    """The PC prompt with the tool, memory, file and PC parts cut."""
    text = pc_compact_prompt() if pc_prompt is None else pc_prompt
    kept: List[str] = []
    found = set()
    for paragraph in _paragraphs(text):
        first = paragraph.lstrip()
        label = next(
            (
                lb
                for lb in CUT_PARAGRAPHS + OPTIONAL_CUT_PARAGRAPHS + (WHERE_LABEL,)
                if first.startswith(lb)
            ),
            None,
        )
        if label == WHERE_LABEL:
            kept.append(f"{OFFLINE_LABEL} {OFFLINE_WHERE}")
            found.add(label)
            continue
        if label:
            found.add(label)
            continue
        lines = []
        for line in paragraph.split("\n"):
            cut = next((c for c in CUT_LINES if line.startswith(c)), None)
            if cut:
                found.add(cut)
            else:
                lines.append(line)
        kept.append("\n".join(lines))
    missing = [m for m in CUT_PARAGRAPHS + (WHERE_LABEL,) + CUT_LINES if m not in found]
    if missing:
        raise PromptDriftError(
            "The flagship's system prompt "
            "(hub/agents/gaia/python/gaia_reference/chat_agent.py, "
            f"_get_system_prompt) no longer has: {missing}. Update CUT_PARAGRAPHS, "
            "CUT_LINES or WHERE_LABEL in util/gen_offline_system_prompt.py to match, "
            f"then run `{FIX_COMMAND}`."
        )
    return "\n\n".join(kept).strip()


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def system_turn(text: str) -> str:
    """The system turn as both engines render it (Qwen's ChatML)."""
    return f"<|im_start|>system\n{text}<|im_end|>\n"


def measure(text: str, tokenizers: Dict[str, Path]) -> dict:
    """The system turn's token count with each model's tokenizer.json."""
    try:
        from tokenizers import Tokenizer
    except ImportError as e:
        raise SystemExit(
            "Measuring needs the `tokenizers` package: `uv pip install tokenizers`."
        ) from e
    unknown = sorted(set(tokenizers) - set(MODELS))
    if unknown or set(tokenizers) != set(MODELS):
        raise SystemExit(
            f"Give one --tokenizer for each of {', '.join(MODELS)}; got "
            f"{', '.join(sorted(tokenizers)) or 'none'}."
        )
    counts = {}
    sources = {}
    for model in MODELS:
        path = tokenizers[model]
        tok = Tokenizer.from_file(str(path))
        counts[model] = len(tok.encode(system_turn(text), add_special_tokens=False).ids)
        sources[model] = {
            "tokenizer_sha256": hashlib.sha256(path.read_bytes()).hexdigest()
        }
    return {
        "sha256": sha256_text(text),
        "counts": "the system turn, <|im_start|>system\\n{prompt}<|im_end|>\\n",
        "tokens": counts,
        "tokenizers": sources,
    }


def load_tokens(text: str, path: Path = TOKENS_PATH) -> dict:
    """The measured token counts, refused when they were measured for another prompt."""
    if not path.is_file():
        raise PromptDriftError(
            f"{path} is missing. Measure the prompt with each model's tokenizer: "
            f"`{FIX_COMMAND} --tokenizer <model>=<tokenizer.json> ...`."
        )
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("sha256") != sha256_text(text):
        raise PromptDriftError(
            f"The offline system prompt changed since its token cost was measured "
            f"({path.name} is for sha256 {data.get('sha256')}). Measure it again: "
            f"`{FIX_COMMAND} --tokenizer <model>=<tokenizer.json> ...` for "
            f"{', '.join(MODELS)}."
        )
    tokens = data.get("tokens", {})
    if sorted(tokens) != sorted(MODELS) or not all(
        isinstance(n, int) and n > 0 for n in tokens.values()
    ):
        raise PromptDriftError(
            f"{path} must give a positive token count for each of {', '.join(MODELS)}."
        )
    return data


def render_tokens_json(data: dict) -> str:
    return json.dumps(data, indent=2, sort_keys=True) + "\n"


def render_ts(text: str, tokens: Dict[str, int]) -> str:
    counts = "".join(f"        '{m}': {tokens[m]},\n" for m in MODELS)
    return (
        "// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.\n"
        "// SPDX-License-Identifier: MIT\n"
        "\n"
        "// Generated from the PC flagship's compact-tier system prompt by "
        "util/gen_offline_system_prompt.py: do not edit.\n"
        f"// Regenerate from the repo root: {FIX_COMMAND}\n"
        "\n"
        "import type { OfflineModelId } from "
        "'../../../optional-modules/gaia-offline-engine';\n"
        "\n"
        "/** The offline chat's system prompt, its sha256, and its system turn's tokens "
        "for each model. */\n"
        "export const OFFLINE_SYSTEM_PROMPT: {\n"
        "    readonly text: string;\n"
        "    readonly sha256: string;\n"
        "    readonly tokens: Readonly<Record<OfflineModelId, number>>;\n"
        "} = {\n"
        f"    text: {json.dumps(text, ensure_ascii=False)},\n"
        f"    sha256: '{sha256_text(text)}',\n"
        "    tokens: {\n"
        f"{counts}"
        "    },\n"
        "};\n"
    )


def outputs(text: str, tokens_data: dict) -> Dict[Path, str]:
    return {
        TEXT_PATH: text,
        TS_PATH: render_ts(text, tokens_data["tokens"]),
        TOKENS_PATH: render_tokens_json(tokens_data),
    }


def _parse_tokenizers(values: Sequence[str]) -> Dict[str, Path]:
    out = {}
    for value in values:
        model, sep, path = value.partition("=")
        if not sep or not path:
            raise SystemExit(f"--tokenizer takes MODEL=PATH, not {value!r}.")
        if not Path(path).is_file():
            raise SystemExit(f"--tokenizer {model}: no file at {path}.")
        out[model] = Path(path)
    return out


def _pin_checkout() -> None:
    """Import gaia and gaia_reference from this checkout, not another editable install."""
    for path in (REPO_ROOT / "hub" / "agents" / "gaia" / "python", REPO_ROOT / "src"):
        if str(path) not in sys.path:
            sys.path.insert(0, str(path))


def main(argv: Optional[Sequence[str]] = None) -> int:
    _pin_checkout()
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument(
        "--check", action="store_true", help="fail if a committed file is stale"
    )
    parser.add_argument(
        "--tokenizer",
        action="append",
        default=[],
        metavar="MODEL=PATH",
        help=f"measure the token cost with this tokenizer.json ({', '.join(MODELS)})",
    )
    args = parser.parse_args(argv)
    text = offline_prompt()
    try:
        if args.tokenizer:
            if args.check:
                raise SystemExit(
                    "--check reads the committed counts; drop --tokenizer."
                )
            tokens_data = measure(text, _parse_tokenizers(args.tokenizer))
        else:
            tokens_data = load_tokens(text)
    except PromptDriftError as e:
        print(str(e), file=sys.stderr)
        return 1
    files = outputs(text, tokens_data)
    if args.check:
        stale = [
            _shown(p)
            for p, body in files.items()
            if not p.is_file() or p.read_bytes() != body.encode("utf-8")
        ]
        if stale:
            print(
                f"Stale offline system prompt files: {', '.join(stale)}. "
                f"Run `{FIX_COMMAND}` and commit the result.",
                file=sys.stderr,
            )
            return 1
        return 0
    for path, body in files.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body.encode("utf-8"))
    print(
        f"offline system prompt: sha256 {sha256_text(text)}, tokens {tokens_data['tokens']}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
