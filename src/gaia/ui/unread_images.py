# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""What a result says of the images its run left out.

A run nobody is asked about sends images only to a reader on this PC or the
image model picked in Settings, and a library file's images only to the reader
it was added for. A person's message in a chat app keeps only the library's rule,
and its reply says so in other words. The gate, or the agent's own program,
reports each image left out in a field of its own. Nothing here searches a page, a
command's output or the model's answer for one.

A result carries them twice: as sentences at its end, for whatever shows plain
text, and as a field (:func:`notice_of`) the apps draw their notice from.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Tuple

from gaia.agents.base.person_approval import visible_line
from gaia.llm.image_gate import (
    FILE_RULE,
    MAYBE,
    NOT_PICKED,
    UNPLACED_READER,
    ImageGate,
    UnreadImage,
)
from gaia.logger import get_logger
from gaia.upload_names import display_file_name

log = get_logger(__name__)

#: The agent's program is too old to keep a library file's images from a reader.
UPDATE = "update"
_KINDS = (NOT_PICKED, FILE_RULE, UPDATE, MAYBE)
#: The run never started: its agent can't leave images unread, and they could have
#: gone to *provider*'s model, or a library file's to one it wasn't added for.
NOT_RUN = "not_run"
NOT_RUN_FILES = "not_run_files"

#: What lets such a run start: a newer agent, or a reader on this PC.
FIX_UPDATE = "update"
FIX_LOCAL = "local_model"

_MAX_NAMED = 3
_MAX_PROVIDER = 80
#: A provider name no chat app reads as formatting or a link.
_PLAIN_NAME = re.compile(r"[A-Za-z0-9 ]+")
_UNCONFIRMED = "a model GAIA can't confirm is on your PC"

#: The tools that open a picture, in either program.
_IMAGE_TOOLS = frozenset({"analyze_image", "answer_question_about_image"})
#: The tools that may read a document's images.
_DOCUMENT_TOOLS = frozenset(
    {
        "add_watch_directory",
        "dump_document",
        "index_directory",
        "index_document",
        "index_documents",
        "query_documents",
        "query_specific_file",
        "search_indexed_chunks",
        "summarize_document",
    }
)
#: How an image tool's error starts when nobody allowed the image, from a
#: program too old to say so in a field.
_REFUSED = re.compile(r"(?:error: )?Nobody allowed sending images to ")


def not_picked(who: Optional[str]) -> str:
    """What an unattended run's agent is told instead of an image reader."""
    return (
        f"Nobody allowed sending images to {who or UNPLACED_READER}, so this image "
        "was not read. GAIA is working on its own, and then images leave this PC "
        "only for the model the user chose in Settings › Models › Reading images."
    )


class RunRefusedError(RuntimeError):
    """An agent too old to leave images unread was not given a run."""

    def __init__(self, kind: str, provider: Optional[str], fixes: List[str]):
        self.item: Dict[str, Any] = {
            "kind": kind,
            "files": [],
            "more": 0,
            "provider": _shown_provider(provider),
            "fixes": fixes,
        }
        super().__init__(_sentence(self.item))


def library_rule_unheld(who: Optional[str]) -> str:
    """The same for an agent that can't tell which library files may go to *who*."""
    return (
        f"Nobody allowed sending images to {who or UNPLACED_READER}, so this image "
        "was not read. Some of the user's library files were added for another model "
        "to read, and this GAIA agent can't tell which."
    )


#: Ends a person's turn whose agent takes neither a file's rule nor "read no images".
#: The apps translate it by its exact text (``SERVER_SENTENCES`` in failedTurn.ts).
AGENT_TOO_OLD_FOR_FILES = (
    "This message wasn't answered. It could have sent images from Documents to a "
    "model they weren't added for, and the GAIA agent on your PC is too old to "
    "leave them out. Update GAIA on your PC in Settings › General › Updates, then "
    "send your message again."
)


@dataclass(frozen=True)
class ToldAgent:
    """What a relayed run's agent was told of its image reader."""

    #: Why an image it refuses stays unread, and who would have got it.
    kind: str
    provider: Optional[str]
    #: The program reports what it leaves out in fields; else only an image
    #: tool's own error says so.
    reports: bool
    #: Its reader gets no images, and it can't name the documents that had some.
    unnamed_documents: bool = False
    #: It holds the images of some documents back.
    withholds: bool = False


class RunText(str):
    """A run's result as text, with the field the apps draw the notice from."""

    unread_images: Optional[Dict[str, Any]] = None
    #: The result alone, without the sentences about images.
    answer: Optional[str] = None
    #: The same for the same reasons, providers and files, in any order.
    unread_key: str = ""
    #: Each reason with its provider, without the files.
    unread_reasons: Tuple[str, ...] = ()

    def notice_alone(self) -> "RunText":
        """The sentences about images, without the result."""
        said = RunText(self.unread_images["text"] if self.unread_images else "")
        said.unread_images = self.unread_images
        said.answer = ""
        said.unread_key = self.unread_key
        said.unread_reasons = self.unread_reasons
        return said


class RunFailedError(RuntimeError):
    """A run failed after leaving images out; its text says both."""

    unread_images: Optional[Dict[str, Any]] = None


class RunTimedOutError(asyncio.TimeoutError):
    """The same for a run stopped for taking too long."""

    unread_images: Optional[Dict[str, Any]] = None


def saved_notice(saved: Any, where: str) -> Optional[Dict[str, Any]]:
    """A notice read back from storage; None, with a warning, when it isn't one.

    A reason this version doesn't know is kept: its text says it.
    """
    from pydantic import ValidationError

    from gaia.ui.models import UnreadImagesNotice

    if saved is None:
        return None
    try:
        UnreadImagesNotice.model_validate(saved)
    except ValidationError as exc:
        log.warning("%s: dropped a notice of unread images: %s", where, exc)
        return None
    return saved


def notice_of(result: Any) -> Optional[Dict[str, Any]]:
    """The images *result* (a run's text or its error) left out, for the apps.

    ``{"text": the sentences result ends with, "items": [{"kind", "files",
    "more", "provider"}]}``, ``more`` being how many images ``files`` leaves out.
    """
    return getattr(result, "unread_images", None)


def written_for_chat(
    text: str, notice: Optional[Dict[str, Any]], shown: Callable[[str], str]
) -> str:
    """A run's *text* with the names in its *notice* written by *shown*."""
    plain = notice["text"] if notice else ""
    if not plain or not text.endswith(plain):
        return text
    said = " ".join(_sentence(_with_names(item, shown)) for item in notice["items"])
    return text.removesuffix(plain) + said


class UnreadImages:
    """The images one run left out, and why.

    *person* is for the answer to somebody's own message, not a run of GAIA's.
    """

    def __init__(self, person: bool = False) -> None:
        self._person = person
        self._groups: Dict[Tuple[str, Optional[str]], List[str]] = {}
        self._gate: Optional[ImageGate] = None
        self._told: Optional[ToldAgent] = None
        self._refused: Optional[Dict[str, Any]] = None
        self._tool = ""
        self._args: Dict[str, Any] = {}

    def follow(self, gate: ImageGate) -> None:
        """Take what *gate* holds back, from the start of its run to the end."""
        self._gate = gate
        gate.tell(self.add)

    def add(self, unread: UnreadImage) -> None:
        kind, file, provider = unread
        if kind not in _KINDS:
            return
        if kind != MAYBE and not file:
            kind = MAYBE
        if kind == MAYBE:
            self._groups.setdefault((MAYBE, None), [])
            return
        # Only the sentence for an unpicked reader names one.
        who = _shown_provider(provider) if kind == NOT_PICKED else None
        names = self._groups.setdefault((kind, who), [])
        name = visible_line(display_file_name(str(file)))
        if name not in names:
            names.append(name)

    # -- a run relayed to the agent's own program -----------------------------

    def refused(self, error: RunRefusedError) -> None:
        """The run never started, so this is all its result says."""
        self._refused = {"text": str(error), "items": [error.item]}

    def agent_told(self, told: Optional[ToldAgent]) -> None:
        self._told = told

    def reported(self, items: Any) -> None:
        """The ``images_unread`` field of a status event from the agent."""
        for item in items if isinstance(items, list) else ():
            if not isinstance(item, dict):
                continue
            file, provider = item.get("file"), item.get("provider")
            self.add(
                UnreadImage(
                    str(item.get("kind")),
                    file if isinstance(file, str) else None,
                    provider if isinstance(provider, str) else None,
                )
            )

    def tool_called(self, tool: str, args: Any) -> None:
        self._tool = tool
        self._args = args if isinstance(args, dict) else {}

    def tool_returned(self, tool: str, data: Any) -> None:
        self._tool = ""
        told = self._told
        if told is None or not isinstance(data, dict):
            return
        if tool in _IMAGE_TOOLS:
            kind = data.get("images_unread")
            if kind == FILE_RULE or (kind == NOT_PICKED and told.reports):
                self._add_picture(kind if kind == FILE_RULE else told.kind, data)
            elif not told.reports and _refused_in_text(data):
                self._add_picture(told.kind, data)
        elif told.unnamed_documents and tool in _DOCUMENT_TOOLS:
            self.add(UnreadImage(MAYBE))

    def _add_picture(self, kind: str, data: Dict[str, Any]) -> None:
        path = (
            data.get("image_path")
            or self._args.get("image_path")
            or self._args.get("path")
        )
        provider = self._told.provider if self._told else None
        self.add(UnreadImage(kind, str(path) if path else None, provider))

    # -- the result -------------------------------------------------------------

    @property
    def notice(self) -> Optional[Dict[str, Any]]:
        """See :func:`notice_of`; None when every image was read."""
        if self._refused is not None:
            return self._refused
        items = self._items()
        return {"text": self._in_words(items), "items": items} if items else None

    def _left_out(self) -> Dict[Tuple[str, Optional[str]], List[str]]:
        if self._refused is not None:
            return {(i["kind"], i["provider"]): [] for i in self._refused["items"]}
        groups = {key: list(names) for key, names in list(self._groups.items())}
        if self._in_doubt():
            groups.setdefault((MAYBE, None), [])
        return groups

    def _key(self) -> str:
        groups = sorted(
            [kind, provider or "", sorted(names)]
            for (kind, provider), names in self._left_out().items()
        )
        return hashlib.sha256(json.dumps(groups).encode("utf-8")).hexdigest()

    def _items(self) -> List[Dict[str, Any]]:
        return [
            {
                "kind": kind,
                "files": names[:_MAX_NAMED],
                "more": max(0, len(names) - _MAX_NAMED),
                "provider": provider,
            }
            for (kind, provider), names in self._left_out().items()
        ]

    def _in_words(
        self, items: List[Dict[str, Any]], shown: Callable[[str], str] = str
    ) -> str:
        say = _sentence_to_a_person if self._person else _sentence
        return " ".join(say(_with_names(item, shown)) for item in items)

    def _in_doubt(self) -> bool:
        """Whether a document is being read whose images may be held back."""
        if self._gate is not None and self._gate.in_doubt():
            return True
        told = self._told
        return told is not None and told.withholds and self._tool in _DOCUMENT_TOOLS

    def added_to(
        self, result: str, shown: Optional[Callable[[str], str]] = None
    ) -> str:
        """*result* ending with the notice, which alone replaces a silent one.

        *shown* writes a file or provider name so that a chat app shows it as text.
        """
        from gaia.automations.runner import is_silent

        notice = self.notice
        if notice is None:
            return result
        text = notice["text"]
        if shown and self._refused is None:
            text = self._in_words(notice["items"], shown)
        silent = not result.strip() if self._person else is_silent(result)
        if silent:
            said = RunText(text)
        elif self._refused is not None and text in result:
            said = RunText(result)
        else:
            said = RunText(f"{result.rstrip()}\n\n{text}")
        said.unread_images = notice
        said.answer = result
        said.unread_key = self._key()
        said.unread_reasons = tuple(
            sorted(f"{kind}:{who or ''}" for kind, who in self._left_out())
        )
        return said

    def added_to_error(self, error: Exception) -> Exception:
        """*error* itself, or one that also says what was left out."""
        text = self.added_to(str(error) or type(error).__name__)
        if notice_of(text) is None:
            return error
        late = isinstance(error, asyncio.TimeoutError)
        failed = (RunTimedOutError if late else RunFailedError)(str(text))
        failed.unread_images = notice_of(text)
        return failed


def _shown_provider(provider: Optional[str]) -> Optional[str]:
    if not provider or provider == UNPLACED_READER:
        return None
    shown = visible_line(provider).strip()
    return shown if len(shown) <= _MAX_PROVIDER else f"{shown[:_MAX_PROVIDER]}…"


def _refused_in_text(data: Dict[str, Any]) -> bool:
    if data.get("success") is not False and data.get("status") != "error":
        return False
    return any(
        isinstance(text, str) and _REFUSED.match(text)
        for text in (data.get("error"), data.get("summary"))
    )


def _with_names(item: Dict[str, Any], shown: Callable[[str], str]) -> Dict[str, Any]:
    who = item["provider"]
    if who is not None and not _PLAIN_NAME.fullmatch(who):
        who = shown(who)
    return {**item, "files": [shown(name) for name in item["files"]], "provider": who}


def _sentence_to_a_person(item: Dict[str, Any]) -> str:
    """One item in words, under the answer to a message from a chat app."""
    kind, who = item["kind"], item["provider"]
    if kind == MAYBE:
        return (
            "Some images in documents may not have been read. The images of a file in "
            "GAIA's library go only to a model it was added for."
        )
    said = f"Images GAIA didn't read: {_names(item)}. "
    if kind != NOT_PICKED:
        one = len(item["files"]) + item["more"] == 1
        them = "it" if one else "them"
        return said + (
            f"{'It was' if one else 'They were'} added for a different model. To have "
            f"the model you use now read {them}, open Documents in the GAIA app and "
            f"read {them} again."
        )
    if who is None:
        return said + (
            "GAIA sends images of files it already has to a model it can't place "
            "only if you choose that model in the GAIA app under Settings › Models › "
            "Reading images."
        )
    return said + (
        f"GAIA sends images of files it already has to {who} only if you choose a "
        f"model from {who} in the GAIA app under Settings › Models › Reading images."
    )


def _sentence(item: Dict[str, Any]) -> str:
    """One item in words; ``unreadImages.*`` in the apps' catalogs says the same."""
    kind, who = item["kind"], item["provider"]
    if kind in (NOT_RUN, NOT_RUN_FILES):
        return _not_run(kind, who, item["fixes"])
    if kind == MAYBE:
        return (
            "Some images in documents may not have been read. When GAIA works on its "
            "own, it sends images only to a model on your PC or to the one you chose "
            "in Settings › Models › Reading images."
        )
    said = f"Images GAIA didn't read: {_names(item)}. "
    one = len(item["files"]) + item["more"] == 1
    them = "it" if one else "them"
    if kind == FILE_RULE:
        return said + (
            f"{'It was' if one else 'They were'} added for a different model. To have "
            f"the model you use now read {them}, open Documents and read {them} again."
        )
    if kind == UPDATE:
        return said + (
            f"The GAIA agent on your PC is too old to read {them} when GAIA works on "
            "its own. Update GAIA on your PC in Settings › General › Updates."
        )
    if who is None:
        return said + (
            "When GAIA works on its own, it sends images to a model it can't place "
            "only if you choose that model in Settings › Models › Reading images."
        )
    return said + (
        f"When GAIA works on its own, it sends images to {who} only if you choose a "
        f"model from {who} in Settings › Models › Reading images."
    )


def _names(item: Dict[str, Any]) -> str:
    names = ", ".join(item["files"])
    return f"{names} and {item['more']} more" if item["more"] else names


def _not_run(kind: str, who: Optional[str], fixes: List[str]) -> str:
    # "Could": the run is refused before anyone knows whether it has images.
    if kind == NOT_RUN_FILES:
        sent = "images from your library to a model they weren't added for"
    else:
        sent = f"images to {who or _UNCONFIRMED}"
    said = (
        f"This job didn't run: it could have sent {sent}, and the GAIA agent on your "
        "PC is too old to leave them out. "
        "Update GAIA on your PC in Settings › General › Updates"
    )
    if FIX_LOCAL in fixes:
        said += (
            ", or choose an image model that runs on your PC in Settings › Models › "
            "Reading images"
        )
    return f"{said}."
