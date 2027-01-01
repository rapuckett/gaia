# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""What a chat app's agent is told of images.

A library file's images go only where the file's own rule lets them, whoever
starts the turn. An automation delivered to a chat app also follows the rule of
one run in the GAIA app: nobody can be asked, so its images go to a model on this
PC or the image model picked in Settings.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Sequence

from gaia.logger import get_logger

log = get_logger(__name__)

#: Under a reply from an agent that can't hold a library file's own rule, and so
#: runs without an image reader.
UPDATE_AGENT = (
    "The GAIA agent on your PC is too old to follow the image choices you made in "
    "Documents, so it reads no images here. Update GAIA on your PC in Settings › "
    "General › Updates."
)
#: Instead of a reply, when that agent can't be run without an image reader.
IMAGES_NOT_HELD = (
    "The GAIA agent on your PC is too old to follow the image choices you made in "
    "Documents, and GAIA couldn't start it with image reading off, so your message "
    "was not answered. Update GAIA on your PC in Settings › General › Updates, then "
    "send it again."
)


def library_field() -> Dict[str, Any]:
    """Who may read each library file's images, beside a person's question.

    When that can't be found out, no library file's images leave this PC.
    """
    from gaia.messaging.bridge import LIBRARY_FILES_KEY
    from gaia.ui.library_reading import saved_library_files

    try:
        told = saved_library_files()
    except Exception:  # noqa: BLE001 - the person's question is still asked
        log.exception("Could not find who may read the library's images")
        told = {"complete": False, "files": []}
    return {LIBRARY_FILES_KEY: told}


def query_fields() -> Dict[str, Any]:
    """The fields beside the question of a turn GAIA started."""
    from gaia.messaging.bridge import LIBRARY_FILES_KEY, UNATTENDED_KEY
    from gaia.ui.library_reading import saved_library_files

    return {UNATTENDED_KEY: True, LIBRARY_FILES_KEY: saved_library_files()}


def why_not_run(model: Optional[str], argv: Sequence[str]) -> Optional[str]:
    """Why an agent too old for the fields may not run the turn, or None.

    It would send an image to its reader without a question, so every model that
    may read one has to be one every image may go to. *model* is the agent's chat model and
    *argv* how it was started.
    """
    from gaia.llm.image_gate import picked_in_settings
    from gaia.llm.inference_location import listed_as_local
    from gaia.llm.library_files import kept_from
    from gaia.ui.library_reading import saved_library_files

    readers = _image_readers(model, argv)
    if readers is None:
        return _too_old(None)
    for reader in readers:
        if listed_as_local(reader):
            continue
        if picked_in_settings(reader):
            if kept_from(saved_library_files(), reader) == []:
                continue
        return _too_old(reader)
    return None


def why_update(model: Optional[str], argv: Sequence[str]) -> Optional[str]:
    """What a person hears once from an agent too old for ``library_files``, which
    then runs without an image reader.

    None while images stay on this PC, or when every library file may go to their
    reader. What GAIA can't tell counts against that. *model* and *argv* are as for
    :func:`why_not_run`.
    """
    from gaia.llm.image_gate import picked_in_settings
    from gaia.llm.inference_location import listed_as_local
    from gaia.llm.library_files import kept_from
    from gaia.ui.library_reading import saved_library_files

    library = saved_library_files()
    if library.get("complete") is True and not library.get("files"):
        return None
    readers = _image_readers(model, argv)
    if readers is None:
        return UPDATE_AGENT
    away = [reader for reader in readers if not listed_as_local(reader)]
    if all(
        kept_from(library, reader, picked=picked_in_settings(reader)) == []
        for reader in away
    ):
        return None
    return UPDATE_AGENT


def _image_readers(model: Optional[str], argv: Sequence[str]) -> Optional[List[str]]:
    """The models that may read images for an agent; None if unknown.

    gaiacpp reads them with its chat *model*, any other program with the one
    ``vision_reader`` picks, so both count.
    """
    import requests

    from gaia.config import GaiaConfig, GaiaConfigError
    from gaia.llm.hybrid import HybridConfigError, is_hybrid_model
    from gaia.llm.lemonade_client import (
        LemonadeClient,
        LemonadeClientError,
        vision_reader,
    )

    try:
        config = GaiaConfig.load()
        chats = (model, config.default_model, config.last_model, *argv)
        if not config.vision_model and any(map(is_hybrid_model, chats)):
            return None  # each question picks its reader anew
        reader, _off = vision_reader(model, LemonadeClient(verbose=False))
        if not model:
            return None
        return [model, reader] if reader and reader != model else [model]
    except (
        GaiaConfigError,
        HybridConfigError,
        LemonadeClientError,
        requests.exceptions.RequestException,
    ) as exc:
        log.warning("Can't tell who reads images for the agent: %s", exc)
        return None


def _too_old(reader: Optional[str]) -> str:
    from gaia.llm.hybrid import HybridConfigError
    from gaia.llm.inference_location import known_cloud_provider, provider_phrase

    provider = None
    try:
        provider = known_cloud_provider(reader) if reader else None
    except HybridConfigError as exc:
        log.warning("Can't tell who runs %s: %s", reader, exc)
    who = provider_phrase(provider) if provider else "a model GAIA cannot place"
    return (
        "This version of the GAIA agent can't ask before it sends an image to "
        f"{who}. Update GAIA on your PC, or choose an image model that runs on it."
    )
