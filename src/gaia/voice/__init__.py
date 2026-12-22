# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Dictation and voice mode: the audio half of a voice session.

See docs/plans/voice.mdx. The apps run voice turns through their normal chat
path; this package listens, transcribes, speaks and interrupts.
"""

from typing import TYPE_CHECKING

from gaia.voice.errors import VoiceError

if TYPE_CHECKING:
    from gaia.voice.session import VoiceOptions, VoiceSession

__all__ = ["VoiceError", "VoiceOptions", "VoiceSession"]


def __getattr__(name: str):
    # Lazy: the session needs numpy, and chat search imports this package at startup.
    if name in ("VoiceOptions", "VoiceSession"):
        from gaia.voice import session

        return getattr(session, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
