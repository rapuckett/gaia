# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Where this session's chat inference actually happens (#3674).

The flagship's system prompt opened with "a personal AI running locally on the
user's machine" no matter what was serving it, so a Fireworks-backed session
told the user its chat was local while the TUI header above it said remote.
Asked outright, the agent went looking through configuration files and still
could not say.

This module answers the question from the live client configuration, so the
prompt can state it and the agent never has to go hunting. One helper, so the
prompt, the TUI status event, and anything else that needs to say where a turn
is processed all give the same answer.

Local *tool* execution is not the same claim: files, shell, documents, RAG
embeddings and memory stay on the machine even when chat is remote. The
description keeps them apart.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Optional

from gaia.llm.lemonade_client import cloud_model_provider
from gaia.logger import get_logger

logger = get_logger(__name__)

#: Display names for the backends a GAIA session can be chatting through.
_DISPLAY_NAMES = {
    "amd": "AMD LLM Gateway",
    "claude": "Anthropic Claude",
    "fireworks": "Fireworks AI",
    "lemonade": "Lemonade on this machine",
    "openai": "OpenAI",
}

#: Cloud providers Lemonade itself routes to. Chat leaves the machine; the
#: Lemonade server the request goes through is still the local one.
_VIA_LEMONADE = frozenset({"amd", "fireworks"})

#: Providers whose display name reads with "the" in a sentence.
_ARTICLED = frozenset({"amd"})


def display_name(provider: str) -> str:
    """The provider's name as people know it, including one the user added."""
    if provider in _DISPLAY_NAMES:
        return _DISPLAY_NAMES[provider]
    from gaia.llm.cloud_providers import label

    return label(provider)


def _via_lemonade(provider: str) -> bool:
    from gaia.llm.cloud_providers import is_added

    return provider in _VIA_LEMONADE or is_added(provider)


def provider_phrase(provider: str) -> str:
    """The provider's name as it reads mid-sentence: "the AMD LLM Gateway"."""
    display = display_name(provider)
    return f"the {display}" if provider in _ARTICLED else display


@dataclass(frozen=True)
class InferenceLocation:
    """Where the chat model runs, and what that does and does not cover."""

    provider: str
    """``lemonade`` | ``fireworks`` | ``amd`` | ``claude`` | ``openai``."""

    model: str
    """The model id actually sent to that provider."""

    remote: bool
    """True when the conversation leaves this machine to be answered."""

    unknown: bool = False
    """True when nothing proves it stays on this PC and nothing says it leaves."""

    @property
    def place(self) -> str:
        """``cloud``, ``this_pc`` or ``unknown``: the vocabulary of ``default_model_place``."""
        if self.remote:
            return "cloud"
        return "unknown" if self.unknown else "this_pc"

    @property
    def display(self) -> str:
        """Human name for the provider, for a prompt or a status line."""
        if self.unknown:
            return "Lemonade"
        return display_name(self.provider)

    @property
    def model_name(self) -> str:
        """Keep cloud model namespaces while hiding Fireworks account and local paths."""
        name = self.model.removeprefix(f"{self.provider}.").rstrip("/")
        if not self.remote or self.provider == "fireworks":
            name = name.rsplit("/", 1)[-1]
        return name or self.model

    def placement(self) -> str:
        """Where the model runs and what leaves the machine, after its name.

        The user-facing half of :meth:`describe`: one line for the TUI and the
        Agent UI. ``describe`` stays the system prompt's fuller wording.
        """
        if self.unknown:
            return (
                "(GAIA can't tell whether it runs on this PC or with a cloud "
                "provider)."
            )
        if not self.remote:
            return (
                "on this machine. GAIA is not sending this conversation to any "
                "cloud provider."
            )
        where = provider_phrase(self.provider)
        return (
            f"on {where} (cloud). Your messages, and anything read from files "
            "or memory, are sent there."
        )

    def notice(self) -> str:
        """The one-line notice a person sees: model, place, what is sent."""
        return f"Using {self.model_name} {self.placement()}"

    def describe(self) -> str:
        """One sentence naming the destination, honest about what is local."""
        if self.unknown:
            return (
                f"Chat inference uses model `{self.model}`, and GAIA can't tell "
                "whether it is answered on this PC or by a cloud provider, so it "
                "isn't claiming either. Never tell the user this conversation "
                "stays on this PC, or that it goes to the cloud; if asked, say "
                "GAIA can't tell where this model runs."
            )
        if not self.remote:
            # "GAIA is not sending it anywhere", not "it cannot go anywhere":
            # Lemonade can itself be configured to route a plainly-named model
            # upstream, which nothing here can see. Claim only GAIA's own
            # routing, or the one line meant to settle this question becomes a
            # privacy assurance GAIA cannot make.
            return (
                f"Chat inference runs through Lemonade on this machine, model "
                f"`{self.model}`. GAIA is not sending this conversation to any "
                "cloud provider."
            )
        via = " via Lemonade" if _via_lemonade(self.provider) else ""
        # Says what is SENT, not merely what is stored: memory and documents
        # live here, but whatever is read out of them to answer goes with the
        # conversation, and "memory runs on this machine" alone reads as a
        # promise that it does not.
        return (
            f"Chat inference runs on {self.display}{via} — a cloud provider — "
            f"using model `{self.model}`. Everything in this conversation is "
            "sent there to be answered, including whatever you read out of "
            "files, documents or memory. Those are stored and searched on this "
            "machine."
        )


def _ask(
    lookup: Optional[Callable[[str], Optional[str]]], model_id: str
) -> Optional[str]:
    """Classify *model_id*, preferring a live client's own classifier.

    A lookup that answers with anything but a provider name is not answering:
    say so in the log and fall through to the module rule, rather than putting
    whatever it returned into the sentence the user reads.
    """
    if lookup is None:
        return cloud_model_provider(model_id)
    answer = lookup(model_id)
    if answer is None or isinstance(answer, str):
        return answer or None
    logger.warning(
        "Ignoring a cloud-provider lookup that answered with %s, not a "
        "provider name; classifying %r by its id instead.",
        type(answer).__name__,
        model_id,
    )
    return cloud_model_provider(model_id)


def resolve_inference_location(
    model: Optional[str],
    *,
    use_claude: bool = False,
    cloud_provider_lookup: Optional[Callable[[str], Optional[str]]] = None,
    proven_local: Optional[Callable[[str], bool]] = None,
) -> InferenceLocation:
    """Classify the backend a session's chat turns are answered by.

    ``model`` is the id actually sent to the provider — ``AgentSDK``'s
    ``effective_model``, not the configured local id, which differs whenever a
    remote backend is selected.

    A model that is neither cloud nor proven local (:func:`runs_on_this_pc`) comes
    back ``unknown=True``; the prompt and notices then claim neither place.

    ``cloud_provider_lookup`` is the live client's own classifier when there is
    one (``LemonadeProvider.cloud_model_provider``), which reads the catalog
    metadata and so recognises a provider discovered at runtime. Without it the
    module-level rule applies: ``<provider>.<id>`` for the two providers GAIA
    knows by name. That rule is what the TUI's own remote badge uses, so the two
    always agree.

    ``proven_local`` replaces the proof that a non-cloud model runs here, for a
    caller that must not read Lemonade's catalog (the stdio status ping reads a
    cached answer instead).
    """
    model_id = (model or "").strip() or "unknown"
    if use_claude:
        return InferenceLocation("claude", model_id, remote=True)
    provider = _ask(cloud_provider_lookup, model_id)
    if provider:
        return InferenceLocation(provider, model_id, remote=True)
    if (proven_local or _proven_local)(model_id):
        return InferenceLocation("lemonade", model_id, remote=False)
    return InferenceLocation("lemonade", model_id, remote=False, unknown=True)


def _proven_local(model_id: str) -> bool:
    """Whether *model_id* is proven to run on this PC; False when nothing can say.

    A catalog that can't be read, or a hybrid whose settings are unusable, is
    an unknown place, never a local one.
    """
    from gaia.llm.hybrid import HybridConfigError
    from gaia.llm.lemonade_client import LemonadeClientError

    try:
        return runs_on_this_pc(model_id)
    except (LemonadeClientError, HybridConfigError) as exc:
        logger.warning("Can't tell where %s runs: %s", model_id, exc)
        return False


def known_cloud_provider(model_id: str) -> str | None:
    """Classify *model_id*, also recognising cloud ids already seen in the catalog.

    ``hybrid`` is cloud when any model that may read a turn is, the classifier
    included: some turns leave the PC.

    Raises:
        HybridConfigError: *model_id* is ``hybrid`` and its settings are unusable.
    """
    from gaia.llm.hybrid import is_hybrid_model, reading_models
    from gaia.llm.lemonade_client import is_cloud_model

    if is_hybrid_model(model_id):
        providers = (known_cloud_provider(m) for m in reading_models(model_id))
        return next(filter(None, providers), None)
    metadata = {"recipe": "cloud"} if is_cloud_model(model_id) else None
    return cloud_model_provider(model_id, metadata)


def declared_on_this_pc(model_id: str) -> bool:
    """True when GAIA declares *model_id* in ``MODELS`` (exact id): local, no network call."""
    from gaia.llm.lemonade_client import MODELS

    return any(req.model_id == model_id for req in MODELS.values())


def runs_on_this_pc(model_id: Optional[str], *, catalog: Optional[dict] = None) -> bool:
    """True only when *model_id* is confirmed to run locally; for data that stays here.

    A model GAIA declares in ``MODELS`` (exact id) is local without a network
    call unless a supplied catalog says otherwise. Every other id must pass
    the Local only rule. Each catalog entry it names must have a known local
    recipe, so an unlisted id, a ``collection.*`` router or an id also listed
    as cloud all count as leaving the PC.

    Raises:
        LemonadeClientError: the catalog couldn't be read, or wasn't a model list.
    """
    from gaia.llm.local_only import recipes_confirm_local, recipes_in_catalog

    model_id = (model_id or "").strip()
    if not model_id or model_id.lower().startswith("claude"):
        return False
    if known_cloud_provider(model_id):
        return False
    declared = declared_on_this_pc(model_id)
    if declared and catalog is None:
        return True

    def fetch_catalog() -> dict:
        if catalog is None:
            return _read_catalog(model_id)
        return _checked_catalog(model_id, catalog)

    recipes = recipes_in_catalog(model_id, {}, fetch_catalog)
    if declared and recipes == [None]:
        return True
    if not recipes_confirm_local(recipes):
        return False
    # Reading the catalog records the cloud ids it lists.
    return not known_cloud_provider(model_id)


def _read_catalog(model_id: str, base_url: Optional[str] = None) -> dict:
    """The model list of the server at *base_url* (None: the configured one).

    Raises:
        LemonadeClientError: it couldn't be read, or wasn't a model list.
    """
    from gaia.llm.lemonade_client import LemonadeClient

    server = {"base_url": base_url} if base_url else {}
    catalog = LemonadeClient(verbose=False, **server).list_models(show_all=True)
    return _checked_catalog(model_id, catalog)


def _checked_catalog(model_id: str, catalog: object) -> dict:
    """*catalog* when it is a model list.

    Raises:
        LemonadeClientError: it wasn't one.
    """
    from gaia.llm.lemonade_client import LemonadeClientError

    data = catalog.get("data") if isinstance(catalog, dict) else None
    if not isinstance(data, list) or not all(isinstance(e, dict) for e in data):
        raise LemonadeClientError(
            "Lemonade's model list came back in an unexpected shape, so GAIA "
            f"can't confirm '{model_id}' runs on this PC. Restart Lemonade in "
            "Settings > Models > Setup and try again."
        )
    return catalog


def listed_as_local(model_id: Optional[str], base_url: Optional[str] = None) -> bool:
    """:func:`check_listed_as_local`, with False when the list can't be read."""
    from gaia.llm.hybrid import HybridConfigError
    from gaia.llm.lemonade_client import LemonadeClientError

    try:
        return check_listed_as_local(model_id, base_url)
    except (LemonadeClientError, HybridConfigError) as exc:
        logger.warning("Can't tell where %s runs: %s", model_id, exc)
        return False


def check_listed_as_local(
    model_id: Optional[str], base_url: Optional[str] = None
) -> bool:
    """True only when the server's model list says *model_id* runs on its machine.

    Stricter than :func:`runs_on_this_pc`, for a question that must not be
    skipped on a guess: an id GAIA declares, or a server on this PC, proves
    nothing, since a proxy can listen here and answer to any name.

    Raises:
        LemonadeClientError: the list couldn't be read, or wasn't a model list.
        HybridConfigError: *model_id* is ``hybrid`` and its settings are unusable.
    """
    from gaia.llm.lemonade_client import _model_ids_match
    from gaia.llm.local_only import is_local_recipe

    model_id = (model_id or "").strip()
    if not model_id or known_cloud_provider(model_id):
        return False
    entries = _read_catalog(model_id, base_url)["data"]
    # Reading the list records the cloud ids in it.
    if known_cloud_provider(model_id):
        return False
    named = [e for e in entries if e.get("id") == model_id] or [
        e for e in entries if _model_ids_match(str(e.get("id") or ""), model_id)
    ]
    return bool(named) and all(
        is_local_recipe(e.get("recipe")) and not e.get("cloud_provider") for e in named
    )
