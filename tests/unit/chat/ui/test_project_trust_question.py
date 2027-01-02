# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The trust card names what trusting a folder does, including to new terminal sessions."""

from gaia.ui.sse_translation import _project_trust_question


def test_the_trust_card_says_the_files_come_from_the_folder_and_what_trust_starts():
    question = _project_trust_question(
        {"folder": "/home/u/app", "files": ["/home/u/app/AGENTS.md"]}
    )
    assert "Trust /home/u/app?" in question
    assert "/home/u/app/AGENTS.md" in question
    assert "They come from the folder, not from you." in question
    assert (
        "lets new terminal sessions save ordinary files here without asking"
        in question
    )
    assert "unless you turn on Ask mode" in question
