# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""What a chat app's agent is told of images in a turn nobody can be asked about.

An automation delivered to a chat app follows the rule of one run in the GAIA
app: its images go to a model on this PC or the image model picked in Settings,
and a library file's only where the file's own rule lets them go too.
"""

from __future__ import annotations

from typing import Any, Dict, Optional, Sequence

from gaia.logger import get_logger

log = get_logger(__name__)


def query_fields() -> Dict[str, Any]:
    """The fields beside the question, for an agent that takes them."""
    from gaia.messaging.bridge import LIBRARY_FILES_KEY, UNATTENDED_KEY
    from gaia.ui.library_reading import saved_library_files

    return {UNATTENDED_KEY: True, LIBRARY_FILES_KEY: saved_library_files()}


def why_not_run(model: Optional[str], argv: Sequence[str]) -> Optional[str]:
    """Why an agent too old for the fields may not run the turn, or None.

    It would send an image to its reader without a question, so that reader has
    to be one every image may go to. *model* is the agent's chat model and
    *argv* how it was started.
    """
    import requests

    from gaia.config import GaiaConfig, GaiaConfigError
    from gaia.llm.hybrid import HybridConfigError, is_hybrid_model
    from gaia.llm.image_gate import picked_in_settings
    from gaia.llm.inference_location import listed_as_local
    from gaia.llm.lemonade_client import (
        LemonadeClient,
        LemonadeClientError,
        vision_reader,
    )
    from gaia.llm.library_files import kept_from
    from gaia.ui.library_reading import saved_library_files

    try:
        config = GaiaConfig.load()
        chats = (model, config.default_model, config.last_model, *argv)
        if not config.vision_model and any(map(is_hybrid_model, chats)):
            return _too_old(None)  # each question picks its reader anew
        reader, off = vision_reader(model, LemonadeClient(verbose=False))
    except (
        GaiaConfigError,
        HybridConfigError,
        LemonadeClientError,
        requests.exceptions.RequestException,
    ) as exc:
        log.warning("Can't tell who reads images in an automation: %s", exc)
        return _too_old(None)
    if off or (reader and listed_as_local(reader)):
        return None
    if reader and picked_in_settings(reader):
        if kept_from(saved_library_files(), reader) == []:
            return None
    return _too_old(reader)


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
