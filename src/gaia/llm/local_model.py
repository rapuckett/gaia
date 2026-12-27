# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Whether a chat model runs on this PC, and the one to use for data that stays here."""

from __future__ import annotations

from typing import Optional

from gaia.llm.hybrid import HybridConfigError
from gaia.llm.inference_location import known_cloud_provider, runs_on_this_pc
from gaia.logger import get_logger

__all__ = [
    "LocalModelError",
    "LocalModelNotDownloadedError",
    "LocalModelUncheckedError",
    "NotALocalModelError",
    "cloud_provider_of",
    "downloaded_on_this_pc",
    "local_chat_model",
    "runs_on_this_pc",
]

logger = get_logger(__name__)


class LocalModelError(RuntimeError):
    """No local model can be used. ``model`` is the one that was refused."""

    def __init__(self, model: str, reason: str):
        super().__init__(f"'{model}' {reason}")
        self.model = model


class LocalModelUncheckedError(LocalModelError):
    """Lemonade's model list couldn't be read; the cause is chained."""

    def __init__(self, model: str):
        super().__init__(
            model, "couldn't be checked: Lemonade's model list didn't load"
        )


class NotALocalModelError(LocalModelError):
    """The default chat model isn't one this PC runs."""

    def __init__(self, model: str):
        super().__init__(model, "isn't a model this PC runs")


class LocalModelNotDownloadedError(LocalModelError):
    """The model would have to be downloaded first."""

    def __init__(self, model: str):
        super().__init__(model, "isn't downloaded on this PC")


# One rule for "runs on this PC": a Hybrid chat counts as local only when every
# model that reads its text, the classifier included, does.
cloud_provider_of = known_cloud_provider


def downloaded_on_this_pc(model_id: str, *, catalog: Optional[dict] = None) -> bool:
    """True when the supplied or default Lemonade catalog lists a downloaded copy.

    Raises:
        LemonadeClientError: the catalog couldn't be read, or wasn't a model list.
    """
    from gaia.llm.lemonade_client import LemonadeClient, _model_ids_match

    # list_models raises on anything but {"data": [{...}, ...]}.
    if catalog is None:
        catalog = LemonadeClient(verbose=False).list_models(show_all=True)
    # Match recipes_in_catalog: an exact id takes precedence over aliases.
    # Otherwise any matching entry could be served, so all must be on disk.
    entries = catalog["data"]
    matches = [entry for entry in entries if entry.get("id") == model_id] or [
        entry for entry in entries if _model_ids_match(entry.get("id"), model_id)
    ]
    return bool(matches) and all(entry.get("downloaded") is True for entry in matches)


def local_chat_model() -> str:
    """The downloaded local chat model to use for data that must stay on this PC.

    The model chat runs, so no second one loads; the machine's default when that
    pick is a cloud one. Never a model Lemonade would download on first use.

    Raises:
        LocalModelError: a subclass naming what is wrong with the model.
    """
    from gaia.llm.hybrid import start_model
    from gaia.llm.lemonade_client import (
        LemonadeClientError,
        resolve_chat_model,
        resolve_default_chat_model,
    )

    model = resolve_default_chat_model()
    try:
        try:
            picked = start_model(resolve_chat_model())
        except HybridConfigError as e:
            # The default stays local and on disk; say why the pick wasn't used.
            logger.warning("Using %s: the hybrid setting can't be read (%s)", model, e)
            picked = model
        if (
            picked != model
            and runs_on_this_pc(picked)
            and downloaded_on_this_pc(picked)
        ):
            return picked
        if picked != model:
            logger.info(
                "Using %s for on-PC work: the chat model %s isn't a downloaded "
                "local model",
                model,
                picked,
            )
        if not runs_on_this_pc(model):
            raise NotALocalModelError(model)
        if not downloaded_on_this_pc(model):
            raise LocalModelNotDownloadedError(model)
    except LemonadeClientError as e:
        raise LocalModelUncheckedError(model) from e
    return model
