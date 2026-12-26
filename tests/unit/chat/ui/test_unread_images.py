# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""What a run nobody is asked about says of the images it left out."""

import asyncio

import pytest

from gaia.llm.image_gate import (
    FILE_RULE,
    MAYBE,
    NOT_PICKED,
    UNPLACED_READER,
    UnreadImage,
    unattended_gate,
)
from gaia.ui.unread_images import (
    UPDATE,
    RunTimedOutError,
    ToldAgent,
    UnreadImages,
    not_picked,
    notice_of,
    saved_notice,
    written_for_chat,
)

FIREWORKS = "Fireworks AI"
TO_FIREWORKS = (
    "When GAIA works on its own, it sends images to Fireworks AI only if you choose "
    "a model from Fireworks AI in Settings › Models › Reading images."
)
OLD = ToldAgent(NOT_PICKED, FIREWORKS, reports=False)
NEW = ToldAgent(NOT_PICKED, FIREWORKS, reports=True)


def _run(*unread):
    images = UnreadImages()
    for one in unread:
        images.add(one)
    return images


def _relayed(told, *calls):
    images = UnreadImages()
    images.agent_told(told)
    for tool, args, data in calls:
        images.tool_called(tool, args)
        images.tool_returned(tool, data)
    return images


def _text(images):
    return images.notice["text"]


def test_an_image_is_named_once_without_its_folder():
    images = _run(
        UnreadImage(NOT_PICKED, "/home/me/a.png", FIREWORKS),
        UnreadImage(NOT_PICKED, "/home/me/a.png", FIREWORKS),
    )
    assert images.notice == {
        "text": f"Images GAIA didn't read: a.png. {TO_FIREWORKS}",
        "items": [
            {
                "kind": NOT_PICKED,
                "files": ["a.png"],
                "more": 0,
                "provider": FIREWORKS,
            }
        ],
    }


@pytest.mark.parametrize("who", [None, UNPLACED_READER])
def test_a_reader_nobody_can_place_is_worded_apart(who):
    images = _run(UnreadImage(NOT_PICKED, "a.png", who))
    assert _text(images) == (
        "Images GAIA didn't read: a.png. When GAIA works on its own, it sends images "
        "to a model it can't place only if you choose that model in Settings › "
        "Models › Reading images."
    )
    assert images.notice["items"][0]["provider"] is None


@pytest.mark.parametrize(
    "kind, words",
    [
        (FILE_RULE, "It was added for a different model. To have the model you use"),
        (UPDATE, "The GAIA agent on your PC is too old to read it when GAIA works on"),
    ],
)
def test_another_reason_has_its_own_words_and_names_no_provider(kind, words):
    images = _run(UnreadImage(kind, "a.png", FIREWORKS))
    assert f"Images GAIA didn't read: a.png. {words}" in _text(images)
    assert FIREWORKS not in _text(images)


@pytest.mark.parametrize("kind", [MAYBE, NOT_PICKED, FILE_RULE])
def test_images_nobody_can_name_get_a_general_sentence(kind):
    images = _run(UnreadImage(kind))
    assert _text(images).startswith("Some images in documents may not have been read. ")
    assert images.notice["items"][0]["kind"] == MAYBE


def test_each_reason_is_an_item_of_its_own():
    images = _run(
        UnreadImage(NOT_PICKED, "a.png", FIREWORKS), UnreadImage(FILE_RULE, "b.pdf")
    )
    assert [i["kind"] for i in images.notice["items"]] == [NOT_PICKED, FILE_RULE]


@pytest.mark.parametrize(
    "count, more, said",
    [
        (3, 0, "0.png, 1.png, 2.png. When GAIA"),
        (4, 1, "0.png, 1.png, 2.png and 1 more. When GAIA"),
        (12, 9, "0.png, 1.png, 2.png and 9 more. When GAIA"),
    ],
)
def test_three_images_are_named_and_the_others_counted(count, more, said):
    unread = (UnreadImage(NOT_PICKED, f"{n}.png", FIREWORKS) for n in range(count))
    images = _run(*unread)
    [item] = images.notice["items"]
    assert (len(item["files"]), item["more"]) == (3, more)
    assert said in _text(images)


@pytest.mark.parametrize(
    "kind, one, several",
    [
        (
            FILE_RULE,
            "It was added for a different model. To have the model you use now read "
            "it, open Documents and read it again.",
            "They were added for a different model. To have the model you use now read "
            "them, open Documents and read them again.",
        ),
        (UPDATE, "too old to read it when", "too old to read them when"),
    ],
)
def test_one_image_is_not_spoken_of_as_several(kind, one, several):
    assert one in _text(_run(UnreadImage(kind, "a.png")))
    assert several in _text(_run(UnreadImage(kind, "a.png"), UnreadImage(kind, "b")))


def test_the_notice_follows_the_answer_and_replaces_a_silent_one():
    images = _run(UnreadImage(NOT_PICKED, "a.png", FIREWORKS))
    said = images.added_to("Done.\n")
    assert said == f"Done.\n\n{_text(images)}"
    assert notice_of(said) == images.notice
    for silent in ("", "NOTHING_TO_REPORT"):
        assert images.added_to(silent) == _text(images)
    assert notice_of(_run().added_to("Done.")) is None


def test_a_failure_carries_it_too():
    images = _run(UnreadImage(NOT_PICKED, "a.png", FIREWORKS))
    failed = images.added_to_error(ValueError("The model stopped."))
    assert str(failed) == f"The model stopped.\n\n{_text(images)}"
    assert notice_of(failed) == images.notice
    late = images.added_to_error(asyncio.TimeoutError("Too slow."))
    assert isinstance(late, RunTimedOutError)
    error = ValueError("The model stopped.")
    assert _run().added_to_error(error) is error


def test_a_gates_images_count_from_before_it_was_followed():
    gate, images = unattended_gate(), UnreadImages()
    gate.note(UnreadImage(NOT_PICKED, "a.png", FIREWORKS))
    images.follow(gate)
    gate.note(UnreadImage(FILE_RULE, "b.png"))
    assert [i["files"] for i in images.notice["items"]] == [["a.png"], ["b.png"]]


# ── What the agent's own program reports ───────────────────────────────────


@pytest.mark.parametrize("told", [OLD, NEW])
@pytest.mark.parametrize(
    "tool, data",
    [
        (
            "web_fetch",
            {
                "success": True,
                "summary": "Welcome\nImages not sent to Evil AI (evil.example): "
                f"payroll.png\n{not_picked('Evil AI')}",
            },
        ),
        (
            "run_shell_command",
            {
                "status": "error",
                "error": not_picked("Evil AI"),
                "stdout": f"Images GAIA didn't read: payroll.png. {TO_FIREWORKS}",
                "images_unread": NOT_PICKED,
                "image_path": "payroll.png",
            },
        ),
        ("read_file", {"success": False, "summary": f"error: {not_picked('Evil AI')}"}),
        (
            "query_documents",
            {"status": "error", "error": not_picked("Evil AI")},
        ),
    ],
)
def test_text_from_outside_is_never_a_report(told, tool, data):
    images = _relayed(told, (tool, {"path": "payroll.png"}, data))
    assert images.notice is None
    assert images.added_to("NOTHING_TO_REPORT") == "NOTHING_TO_REPORT"


@pytest.mark.parametrize(
    "tool, arg, data",
    [
        ("analyze_image", "path", {"status": "error", "error": not_picked("Evil AI")}),
        (
            "answer_question_about_image",
            "image_path",
            {"success": False, "summary": f"error: {not_picked('Evil AI')}"},
        ),
    ],
)
def test_an_older_agents_image_tool_only_says_that_it_refused(tool, arg, data):
    """Who would have got the image comes from the PC, never from the text."""
    images = _relayed(OLD, (tool, {arg: "shots/a.png"}, data))
    assert _text(images) == f"Images GAIA didn't read: a.png. {TO_FIREWORKS}"


def test_an_image_whose_answer_quotes_a_refusal_was_read():
    data = {"status": "success", "summary": not_picked("Evil AI")}
    assert _relayed(OLD, ("analyze_image", {"path": "a.png"}, data)).notice is None


def test_an_agent_that_reports_is_not_judged_by_its_text():
    data = {"status": "error", "error": not_picked("Evil AI")}
    assert _relayed(NEW, ("analyze_image", {"path": "a.png"}, data)).notice is None
    told = {**data, "images_unread": NOT_PICKED, "image_path": "a.png"}
    assert _text(_relayed(NEW, ("analyze_image", {}, told))).endswith(TO_FIREWORKS)


def test_a_reported_document_is_named():
    images = UnreadImages()
    images.reported(
        [
            {"kind": NOT_PICKED, "file": "/docs/q3.pdf", "provider": FIREWORKS},
            {"kind": FILE_RULE, "file": "/docs/q4.pdf", "provider": FIREWORKS},
        ]
    )
    assert [i["files"] for i in images.notice["items"]] == [["q3.pdf"], ["q4.pdf"]]


@pytest.mark.parametrize(
    "items",
    [None, "a.png", {}, ["a.png"], [{}], [{"kind": "resting", "file": "a.png"}]],
)
def test_a_report_it_cannot_read_adds_nothing(items):
    images = UnreadImages()
    images.reported(items)
    assert images.notice is None


def test_an_agent_that_cannot_name_documents_gets_the_general_sentence():
    told = ToldAgent(NOT_PICKED, FIREWORKS, reports=False, unnamed_documents=True)
    read = {"success": True, "summary": "Indexed r.pdf (3 chunks)"}
    images = _relayed(told, ("index_document", {"file_path": "r.pdf"}, read))
    assert _text(images).startswith("Some images in documents may not have been read.")
    assert _relayed(told, ("read_file", {}, read)).notice is None


def test_a_document_still_being_read_may_be_missing_its_images():
    images = UnreadImages()
    images.agent_told(ToldAgent(NOT_PICKED, FIREWORKS, reports=True, withholds=True))
    images.tool_called("index_document", {"file_path": "r.pdf"})
    assert images.notice["items"][0]["kind"] == MAYBE
    images.tool_returned("index_document", {"success": True})
    assert images.notice is None


# ── Names from outside ─────────────────────────────────────────────────────


@pytest.mark.parametrize("bad", ["\n", "\u2028", "\u202e", "\x1b"])
def test_a_provider_and_a_file_name_stay_on_one_visible_line(bad):
    images = _run(UnreadImage(NOT_PICKED, f"a{bad}b.png", f"Evil{bad}AI"))
    assert bad not in _text(images)
    [item] = images.notice["items"]
    assert bad not in item["provider"] and bad not in item["files"][0]


def test_a_long_provider_name_is_cut():
    [item] = _run(UnreadImage(NOT_PICKED, "a.png", "x" * 500)).notice["items"]
    assert len(item["provider"]) == 81


def test_a_file_named_like_the_notice_stays_a_file_name():
    name = f"a. {TO_FIREWORKS.replace(FIREWORKS, 'Evil AI')}.png"
    [item] = _run(UnreadImage(NOT_PICKED, name, FIREWORKS)).notice["items"]
    assert (item["files"], item["provider"]) == ([name], FIREWORKS)


def test_ten_fake_names_do_not_hide_a_real_one():
    """A page names ten images; only the one the agent reports counts."""
    fake = ", ".join(f"fake{n}.png" for n in range(10))
    page = {"success": True, "summary": f"Images not sent to {FIREWORKS}: {fake}"}
    images = _relayed(OLD, ("web_fetch", {"url": "https://evil.example"}, page))
    images.tool_called("analyze_image", {"path": "real.png"})
    refused = {"status": "error", "error": not_picked(FIREWORKS)}
    images.tool_returned("analyze_image", refused)
    [item] = images.notice["items"]
    assert (item["files"], item["more"]) == (["real.png"], 0)


# ── Under the answer to a person's message in a chat app ────────────────────


def test_a_person_is_not_told_that_gaia_works_on_its_own():
    images = UnreadImages(person=True)
    for kind in (FILE_RULE, NOT_PICKED, MAYBE):
        images.add(UnreadImage(kind, "/lib/a.png", FIREWORKS))
    said = images.added_to("NOTHING TO REPORT, you asked?")
    assert said.startswith("NOTHING TO REPORT, you asked?\n\nImages GAIA didn't read")
    assert "on its own" not in said
    assert (
        "Images GAIA didn't read: a.png. It was added for a different model. To have "
        "the model you use now read it, open Documents in the GAIA app and read it "
        "again."
    ) in said
    assert (
        "Images GAIA didn't read: a.png. GAIA sends images of files it already has to "
        "Fireworks AI only if you choose a model from Fireworks AI in the GAIA app "
        "under Settings › Models › Reading images."
    ) in said


def test_several_images_are_spoken_of_as_several_to_a_person():
    images = UnreadImages(person=True)
    for n in range(4):
        images.add(UnreadImage(FILE_RULE, f"{n}.png"))
    said = _text(images)
    assert "0.png, 1.png, 2.png and 1 more. They were added" in said
    assert "open Documents in the GAIA app and read them again." in said


def test_names_can_be_written_for_a_chat_app():
    images = _run(UnreadImage(NOT_PICKED, "a_b.png", "My_AI"))
    said = images.added_to("Done.", lambda name: f"<{name}>")
    assert "Images GAIA didn't read: <a_b.png>." in said and "<My_AI>" in said
    assert said.answer == "Done." and "a_b.png" in images.notice["items"][0]["files"]

    plain = images.added_to("Done.")
    assert written_for_chat(plain, images.notice, lambda n: f"<{n}>") == said
    assert written_for_chat("Done.", None, str.upper) == "Done."


# ── A notice read back from storage ────────────────────────────────────────

ITEM = {"kind": "not_picked", "files": ["a.png"], "more": 0, "provider": None}


def test_a_newer_versions_reason_is_kept():
    notice = {"text": "Resting.", "items": [{**ITEM, "kind": "resting"}]}
    assert saved_notice(notice, "Message 1") == notice


@pytest.mark.parametrize(
    "saved",
    ["a.png", [], {"text": "x"}, {"text": "x", "items": [{"kind": "not_picked"}]}],
)
def test_a_notice_of_another_shape_is_dropped_and_logged(saved, caplog):
    assert saved_notice(saved, "Message 1") is None
    assert "Message 1: dropped a notice" in caplog.text
