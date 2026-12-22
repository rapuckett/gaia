# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""Guards gaiacpp's voice-turn note against drift from the Python agent's.

Voice mode reads aloud the ``<spoken>`` lead the note asks for, whichever
harness answers. ``kVoiceTurnNote`` in ``cpp/agents/gaiacpp/gaia_voice.cpp``
is ``VOICE_TURN_NOTE`` with one sentence adapted: gaiacpp has no
``set_voice_setting`` tool, so it points the user at Settings instead.
"""

import codecs
import re
from pathlib import Path

from gaia.voice.prompt import VOICE_TURN_NOTE

CPP_PATH = (
    Path(__file__).resolve().parents[2]
    / "cpp"
    / "agents"
    / "gaiacpp"
    / "gaia_voice.cpp"
)
NOTE_RE = re.compile(
    r"const char\* const kVoiceTurnNote =\s*(?P<body>(?:\"(?:[^\"\\]|\\.)*\"\s*)+);"
)
LITERAL_RE = re.compile(r"\"((?:[^\"\\]|\\.)*)\"")

PYTHON_SENTENCE = (
    "To change your own voice, speed, volume, captions, chime or wake word, call "
    "set_voice_setting; other settings are the user's to change in Settings. "
)
GAIACPP_SENTENCE = (
    "Your voice, speed, volume, captions, chime and wake word are the user's to "
    "change in Settings › Voice, as are other settings. "
)


def _cpp_note() -> str:
    match = NOTE_RE.search(CPP_PATH.read_text(encoding="utf-8"))
    assert match, f"no kVoiceTurnNote literal found in {CPP_PATH}"
    escaped = "".join(LITERAL_RE.findall(match["body"]))
    # C escapes to bytes, then the bytes as the UTF-8 the compiler emits.
    return codecs.decode(escaped, "unicode_escape").encode("latin-1").decode("utf-8")


def test_the_python_note_still_has_the_sentence_gaiacpp_adapts():
    assert PYTHON_SENTENCE in VOICE_TURN_NOTE


def test_the_cpp_note_is_the_python_note_with_that_sentence_adapted():
    assert _cpp_note() == VOICE_TURN_NOTE.replace(PYTHON_SENTENCE, GAIACPP_SENTENCE)
