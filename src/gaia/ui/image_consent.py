# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""What a turn started away from the PC may do with images the agent opens.

The agent checks where the reading model runs and asks before an image leaves
the PC. This works out what it is told: which reader the user already agreed
to, and who runs it.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Collection, Dict, Optional

from gaia.llm.inference_location import InferenceLocation, provider_phrase


@dataclass(frozen=True)
class ImageConsent:
    """The ``image_consent`` a relayed turn carries."""

    #: The one model the user's earlier yes covers.
    allowed_model: Optional[str] = None
    #: Who runs the reader, as it reads mid-sentence; None when GAIA can't tell.
    provider_name: Optional[str] = None

    def body(self) -> Dict[str, Any]:
        return {
            "required": True,
            "allowed_model": self.allowed_model,
            "provider_name": self.provider_name,
        }


def consent_key(place: Optional[InferenceLocation]) -> Optional[str]:
    """What the phone keeps a yes to *place* under; None when it can't keep one.

    Mirrors ``rememberedAs`` in the phone app. A server the user added counts as
    another place once it moves between this PC, the local network and the
    internet. One addressed by name can't be told apart, so moving it to another
    address doesn't ask again.
    """
    from gaia.llm.cloud_providers import RESERVED_IDS

    from .routers.providers import provider_network

    if place is None or not place.remote or not place.provider:
        return None
    network = provider_network(place.provider)
    if network in ("this_pc", "local_network"):
        return f"{place.provider}@{network}"
    if network is None and place.provider not in RESERVED_IDS:
        return f"{place.provider}@unplaced"
    return place.provider


def is_agreed(
    place: Optional[InferenceLocation], images_allowed: Optional[Collection[str]]
) -> bool:
    """Whether the yeses sent with the turn cover a reader at *place*."""
    key = consent_key(place)
    return key is not None and key in (images_allowed or ())


def provider_name(place: Optional[InferenceLocation]) -> Optional[str]:
    if place is None or not place.remote or not place.provider:
        return None
    return provider_phrase(place.provider)
