# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""What a run nobody is asked about says of the images it left out."""

from gaia.llm.image_gate import UNPLACED_READER
from gaia.ui.unread_images import UnreadImages, not_picked, unread_images_line


def _run(*events):
    unread = UnreadImages()
    unread.collect(events)
    return unread


def _refused(path, who="Fireworks AI"):
    return (
        {"type": "tool_start", "tool": "analyze_image"},
        {"type": "tool_args", "args": {"image_path": path}},
        {"type": "tool_result", "data": {"error": not_picked(who)}},
    )


def test_a_refused_image_is_named_once_without_its_folder():
    note = _run(*_refused("/home/me/a.png"), *_refused("/home/me/a.png")).note
    assert note == (
        "Images GAIA didn't read: a.png. When GAIA works on its own, it sends images "
        "to Fireworks AI only if you choose a model from Fireworks AI in Settings › "
        "Models › Reading images."
    )
    assert "/home/me" not in note


def test_a_reader_nobody_can_place_is_worded_apart():
    note = _run(*_refused("a.png", UNPLACED_READER)).note
    assert note == (
        "Images GAIA didn't read: a.png. When GAIA works on its own, it sends images "
        "to a model it can't place only if you choose that model in Settings › "
        "Models › Reading images."
    )


def test_documents_named_by_a_tools_summary_are_added():
    line = unread_images_line(
        {
            "unread_images_wait_for": "Fireworks AI",
            "images_held": [{"path": "/docs/q3.pdf"}, {"path": "/docs/q4.pdf"}],
        }
    )
    assert line == "Images not sent to Fireworks AI: q3.pdf, q4.pdf"
    note = _run({"type": "tool_result", "summary": f"2 results\n{line}"}).note
    assert note.startswith("Images GAIA didn't read: q3.pdf, q4.pdf. ")


def test_a_result_with_nothing_unread_has_no_line():
    assert unread_images_line({"status": "success"}) == ""


def test_a_long_list_is_cut():
    events = [event for n in range(12) for event in _refused(f"{n}.png")]
    assert "9.png, …. When GAIA" in _run(*events).note


def test_the_note_follows_the_answer_and_replaces_a_silent_one():
    unread = _run(*_refused("a.png"))
    assert unread.added_to("Done.\n") == f"Done.\n\n{unread.note}"
    assert unread.added_to("") == unread.note
    assert _run().added_to("Done.") == "Done."
