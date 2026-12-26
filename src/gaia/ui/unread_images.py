# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""What the result of an unattended run says of the images it left out.

A run nobody is asked about sends images only to a reader on this PC or the
image model picked in Settings. The agent hears why an image was not read; this
finds those images in the run's events and names them in its result.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Optional

from gaia.agents.base.person_approval import visible_line
from gaia.llm.image_gate import UNPLACED_READER
from gaia.upload_names import display_file_name

#: How both agents, and :func:`not_picked`, word a refused image.
_REFUSED = re.compile(r"Nobody allowed sending images to (.+?), so this image was")
#: The line a tool's summary ends with (``unread_images_line``).
_UNREAD_LINE = re.compile(r"^Images not sent to (.+?): (.+)$", re.MULTILINE)

_MAX_NAMED = 10


def not_picked(who: Optional[str]) -> str:
    """What an unattended run's agent is told instead of an image reader."""
    return (
        f"Nobody allowed sending images to {who or UNPLACED_READER}, so this image "
        "was not read. GAIA is working on its own, and then images leave this PC "
        "only for the model the user chose in Settings, under Reading images."
    )


def unread_images_line(data: Dict[str, Any]) -> str:
    """The summary line naming the files *data* says went without their images."""
    who = data.get("unread_images_wait_for") or data.get("images_withheld_from")
    names = [
        display_file_name(held["path"])
        for held in data.get("images_held") or ()
        if isinstance(held, dict) and isinstance(held.get("path"), str)
    ]
    for unread in data.get("images_not_read") or ():
        waits = (
            re.search(r"would go to (.+?), and nobody", str(unread.get("reason")))
            if isinstance(unread, dict)
            else None
        )
        if waits:
            who = waits.group(1)
            names.append(str(unread.get("file")))
    if not names:
        return ""
    return f"Images not sent to {who or UNPLACED_READER}: " + ", ".join(
        visible_line(name) for name in dict.fromkeys(names)
    )


class UnreadImages:
    """The images one run left out, and who would have got them."""

    def __init__(self) -> None:
        self._names: List[str] = []
        self._who: Optional[str] = None

    def collect(self, events: Iterable[Any]) -> None:
        """Add what a finished run's *events* say was not read."""
        args: Dict[str, Any] = {}
        for event in events:
            kind = event.get("type") if isinstance(event, dict) else None
            if kind == "tool_start":
                args = {}
            elif kind == "tool_args":
                args = event["args"] if isinstance(event.get("args"), dict) else {}
            elif kind == "tool_result":
                self._collect_result(event, args)

    def _collect_result(self, event: Dict[str, Any], args: Dict[str, Any]) -> None:
        data = event.get("data") if isinstance(event.get("data"), dict) else {}
        for text in (data.get("error"), data.get("summary"), event.get("summary")):
            refused = _REFUSED.search(text) if isinstance(text, str) else None
            if refused:
                path = args.get("image_path") or args.get("path")
                path = path or data.get("image_path")
                self._add(refused.group(1), display_file_name(str(path or "?")))
                return
            unread = _UNREAD_LINE.search(text) if isinstance(text, str) else None
            if unread:
                for name in unread.group(2).split(", "):
                    self._add(unread.group(1), name)
                return

    def _add(self, who: str, name: str) -> None:
        self._who = who
        name = visible_line(name)
        if name not in self._names:
            self._names.append(name)

    @property
    def note(self) -> str:
        """The sentences the run's result ends with; empty when every image was read.

        The apps show it in the user's language: ``unreadImages.core.ts`` matches
        these words.
        """
        if not self._names:
            return ""
        names = ", ".join(self._names[:_MAX_NAMED])
        if len(self._names) > _MAX_NAMED:
            names += ", …"
        if self._who == UNPLACED_READER:
            return (
                f"Images GAIA didn't read: {names}. GAIA can't tell where the model "
                "that reads images runs. When GAIA works on its own, it sends images "
                "to that model only if you chose it in Settings, under Reading images."
            )
        return (
            f"Images GAIA didn't read: {names}. They would have gone to {self._who}. "
            "When GAIA works on its own, it sends images there only if you chose that "
            "model in Settings, under Reading images."
        )

    def added_to(self, result: str) -> str:
        """*result* ending with :attr:`note`, which alone replaces a silent one."""
        from gaia.automations.runner import is_silent

        if not self.note:
            return result
        return self.note if is_silent(result) else f"{result.rstrip()}\n\n{self.note}"
