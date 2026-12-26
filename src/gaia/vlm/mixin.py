# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""
VLMToolsMixin - Vision Language Model tools for image analysis.

Provides generic VLM capabilities that can be used across any GAIA agent:
- Image description and analysis
- Question answering about images

Example:
    from gaia.agents.base import Agent
    from gaia.vlm import VLMToolsMixin

    class MyVisionAgent(Agent, VLMToolsMixin):
        def __init__(self):
            super().__init__()
            self.init_vlm()  # Initialize and auto-register tools

        def _register_tools(self):
            '''Required abstract method - VLM tools already registered in __init__.'''
            pass

        def _get_system_prompt(self):
            return "You analyze images. Use analyze_image or answer_question_about_image tools."
"""

import time
from pathlib import Path
from typing import Any, Dict, Optional

from gaia.agents.tools.connect_card import AGENT_UI, agent_surface
from gaia.agents.tools.path_access import image_file_error, read_access_error
from gaia.llm.image_gate import (
    FILE_RULE,
    MAYBE,
    NOT_PICKED,
    current_gate,
    image_left_unread,
)
from gaia.llm.lemonade_client import DEFAULT_MODEL_NAME
from gaia.llm.library_files import gate_in_run
from gaia.llm.vlm_client import VisionModelMissingError
from gaia.logger import get_logger
from gaia.tool_cancellation import tool_cancelled, waiting_for_user

logger = get_logger(__name__)

DEFAULT_VLM_MODEL = DEFAULT_MODEL_NAME

#: Put on a call that found no vision model, so the model stops instead of reading the pixels with code.
VISION_MISSING_HINT = (
    "Reading images needs the vision model, which isn't downloaded. Do not try "
    "to read the image another way (code, a script, the file's bytes). Tell the "
    "user GAIA needs the vision model to see images and how to download it, as "
    "the error says, then stop."
)


#: The same in the Agent UI, which shows a download button under the step:
#: the answer points at it rather than at a model file or another app.
VISION_MISSING_IN_APP_ERROR = (
    "GAIA's vision model isn't downloaded, so it can't read images yet."
)
VISION_MISSING_IN_APP_HINT = (
    "Reading images needs the vision model, which isn't downloaded. Do not try "
    "to read the image another way (code, a script, the file's bytes). GAIA is "
    "showing the user a 'Get the vision model' button under this step. Tell "
    "the user in a sentence or two that GAIA needs its vision model to see "
    "images, that the button downloads it, and to ask again afterwards. Do not "
    "name a model file, a size, a settings path or another app. Then stop."
)


#: Why a library file's picture was not sent, for the model.
_LIBRARY_RULES = {
    FILE_RULE: "This library file was added for another model to read",
    NOT_PICKED: (
        "The images of this library file go only to a model on this PC or the one "
        "chosen in Settings › Models › Reading images"
    ),
    MAYBE: "GAIA can't tell which model may read this file's images",
}


def _abandoned(path: Path) -> Dict[str, Any]:
    """The answer of an image tool that outlived its time limit."""
    return {
        "status": "error",
        "error": "GAIA is no longer waiting for this image, so it was not read.",
        "image_path": str(path),
    }


def _vision_model_missing(
    error: VisionModelMissingError, path: Path, surface: Optional[str] = None
) -> Dict[str, Any]:
    """The tool result for an image no vision model can read yet; the UI offers the download."""
    in_app = surface == AGENT_UI
    return {
        "status": "error",
        "error": VISION_MISSING_IN_APP_ERROR if in_app else str(error),
        "image_path": str(path),
        "needs_model": "vision",
        "hint": VISION_MISSING_IN_APP_HINT if in_app else VISION_MISSING_HINT,
    }


# Subject-specific asks (text, faces, objects) go to answer_question_about_image.
_FOCUS_PROMPTS = {
    "composition": "Analyze the composition, framing, and arrangement of elements in this image.",
    "colors": "Describe the color palette, color relationships, and color mood in this image.",
    "mood": "Describe the mood, atmosphere, and emotional tone conveyed by this image.",
    "details": "Provide detailed observations about textures, materials, and fine details in this image.",
    "all": "Provide a detailed description of this image including composition, colors, mood, style, and interesting elements.",
}
IMAGE_ANALYSIS_FOCUSES = frozenset(_FOCUS_PROMPTS)


class VLMToolsMixin:
    """
    Mixin providing Vision Language Model (VLM) tools for image analysis.

    Tools provided:
    - analyze_image: Get detailed description of an image
    - answer_question_about_image: Answer specific questions about an image

    Attributes:
        vlm_model: VLM model to use (default: Gemma-4-E4B-it-GGUF)
        vlm_client: VLMClient instance for API calls
    """

    # Instance state (initialized by init_vlm)
    vlm_model: str
    vlm_client: Any  # Type: VLMClient (avoiding circular import)

    def init_vlm(
        self,
        model: Optional[str] = DEFAULT_VLM_MODEL,
        base_url: Optional[str] = None,
    ) -> None:
        """
        Initialize VLM tools and register them with the agent.

        This method both initializes VLM state AND registers the tools automatically.
        No need to call register_vlm_tools() separately.

        Args:
            model: VLM model to use for image analysis; None when reading
                images is off (an NPU chat model that reads no images), so the tools say so
            base_url: Lemonade Server base URL (default: LEMONADE_BASE_URL,
                else GAIA's own Lemonade)

        Example:
            self.init_vlm()  # Use default Gemma-4-E4B
        """
        from gaia.llm.vlm_client import VLMClient

        self.vlm_model = model
        self.vlm_base_url = base_url
        self.vlm_client = (
            None if model is None else VLMClient(vlm_model=model, base_url=base_url)
        )

        logger.debug(f"VLM tools initialized: model={model}")

        # Register VLM tools automatically during init
        from gaia.agents.base.tools import tool

        @tool(
            atomic=True,
        )
        def analyze_image(image_path: str, focus: str = "all") -> Dict[str, Any]:
            """Analyze an image with a chosen broad visual focus.

            Args:
                image_path: Local path to the image to analyze.
                focus: composition, colors, mood, details, or all (default).
                    For text, faces, or an object, use
                    answer_question_about_image instead.
            """
            return self._analyze_image(image_path, focus)

        @tool(
            atomic=True,
        )
        def answer_question_about_image(
            image_path: str, question: str
        ) -> Dict[str, Any]:
            """Answer a specific question about an image.

            Args:
                image_path: Local path to the image to analyze.
                question: The exact question to answer, for example whether text
                    is legible, what a person is doing, or which objects appear.
            """
            return self._answer_question_about_image(image_path, question)

        # Tools are automatically registered by the @tool decorator above
        # No need to call register_tool() - it doesn't exist anyway

    def _vision_off(self, image_path: str) -> Optional[Dict[str, Any]]:
        """The tools' answer while reading images is off; None when it is on."""
        # init_vlm(model=None) turned reading off; a host that never ran it isn't off.
        if "vlm_model" not in vars(self) or self.vlm_model is not None:
            return None
        from gaia.llm.lemonade_client import vision_off_reason

        return {
            "status": "error",
            "error": vision_off_reason(getattr(self, "vlm_base_url", None)),
            "image_path": image_path,
        }

    def _image_reader(self) -> Any:
        """The client that reads the next image: one for a vision model that is
        already loaded, so the read doesn't unload it, else ``vlm_client``.
        """
        from gaia.llm.lemonade_client import resident_vision_model
        from gaia.llm.vlm_client import VLMClient

        configured = self.vlm_client
        resident = resident_vision_model(configured.vlm_model, client=configured.client)
        if resident == configured.vlm_model:
            return configured
        logger.info(
            "Reading the image with %s, which is already loaded, instead of %s: "
            "loading %s would unload it.",
            resident,
            configured.vlm_model,
            configured.vlm_model,
        )
        return VLMClient(vlm_model=resident, base_url=configured.base_url)

    def _ask_to_send(
        self, reader: Any, path: Path, question: str
    ) -> Optional[Dict[str, Any]]:
        """The tool's answer when the image may not go to *reader*; None when it may.

        Asks only in a turn started on a phone, and only about a model not
        proven to run on this PC. A tool the agent stopped waiting for asks
        nothing, and a yes that comes after that sends nothing.
        """
        if tool_cancelled():
            return _abandoned(path)
        gate = current_gate()
        if gate is None:
            return None
        own = gate_in_run(self, str(path))
        kept_from = own and own.withheld_from(reader.vlm_model, reader.base_url)
        if kept_from:
            kind = own.rule
            if kind == MAYBE and gate.withheld_from(reader.vlm_model, reader.base_url):
                kind = NOT_PICKED
            image_left_unread(str(path), kept_from, kind)
            return {
                "status": "error",
                "error": (
                    f"{_LIBRARY_RULES[kind]}, so it was not sent to {kept_from}. "
                    "Tell the user what you could not see. Don't try to read the "
                    "image another way: no shell commands, OCR tools or guesses."
                ),
                "image_path": str(path),
            }
        why = gate.ask(
            reader.vlm_model,
            lambda who: self._send_answer(who, path, question),
            reader.base_url,
        )
        # Stop may land while the question is up, or just after a yes.
        stop = getattr(self, "_cancel_event", None)
        if stop is not None and stop.is_set():
            why = "Stopped, so this image was not read."
        elif tool_cancelled():
            return _abandoned(path)
        elif why is not None:
            image_left_unread(
                str(path), gate.withheld_from(reader.vlm_model, reader.base_url)
            )
        if why is None:
            return None
        return {"status": "error", "error": why, "image_path": str(path)}

    def _send_answer(
        self, provider: Optional[str], path: Path, question: str
    ) -> Optional[bool]:
        """The user's answer to sending an image to *provider*; None when nobody gave one."""
        from gaia.agents.base.call_risk import (
            IMAGE_READER_ARG,
            NEEDS_PERSON_ARG,
            RISK_NOTE_ARG,
        )
        from gaia.agents.base.person_approval import a_person_can_answer_about_images
        from gaia.agents.base.tool_grants import SEND_IMAGE_PROMPT_TOOL

        console = getattr(self, "console", None)
        if not a_person_can_answer_about_images(console):
            return None
        if provider:
            note = (
                f"{provider[:1].upper()}{provider[1:]} gets this image and what "
                "GAIA asks about it."
            )
        else:
            note = (
                "GAIA can't tell which company's model reads this image. That "
                "model gets the image and what GAIA asks about it."
            )
        args = {
            "path": str(path),
            "question": question,
            RISK_NOTE_ARG: f"{note} Your answer covers images for the rest of this reply.",
            NEEDS_PERSON_ARG: True,
        }
        if provider:
            args[IMAGE_READER_ARG] = provider
        started = time.perf_counter()
        try:
            with waiting_for_user():
                if console.confirm_tool_execution(SEND_IMAGE_PROMPT_TOOL, args) is True:
                    return True
        finally:
            self._confirmation_wait_s = (
                getattr(self, "_confirmation_wait_s", 0.0) or 0.0
            ) + (time.perf_counter() - started)
        if console.confirmation_timed_out(
            SEND_IMAGE_PROMPT_TOOL
        ) or console.confirmation_unattended(SEND_IMAGE_PROMPT_TOOL):
            return None
        return False

    def _analyze_image(self, image_path: str, focus: str = "all") -> Dict[str, Any]:
        """
        Analyze an image with VLM and provide detailed description.

        Args:
            image_path: Path to image file
            focus: What to focus on in the analysis

        Returns:
            Dict with status, description, and metadata
        """
        if isinstance(focus, str):
            focus = focus.strip().lower()
        if not isinstance(focus, str) or focus not in IMAGE_ANALYSIS_FOCUSES:
            choices = ", ".join(sorted(IMAGE_ANALYSIS_FOCUSES))
            return {
                "status": "error",
                "error": (
                    f"Unknown focus '{focus}'. Use one of: {choices}; for a "
                    "specific question about text, faces, or an object, call "
                    "answer_question_about_image."
                ),
            }

        off = self._vision_off(image_path)
        if off:
            return off
        path = Path(image_path)
        denied = read_access_error(self, path)
        if denied:
            return denied
        not_a_file = image_file_error(path, image_path)
        if not_a_file:
            return not_a_file

        prompt = _FOCUS_PROMPTS[focus]

        try:
            # Read image file as bytes (VLMClient expects bytes, not path)
            image_bytes = path.read_bytes()

            # VLMClient.extract_from_image expects bytes and returns markdown string
            reader = self._image_reader()
            refused = self._ask_to_send(reader, path, prompt)
            if refused:
                return refused
            description = reader.extract_from_image(image_bytes, prompt=prompt)

            return {
                "status": "success",
                "image_path": str(path),
                "focus": focus,
                "description": description,
                "model": reader.vlm_model,
            }

        except VisionModelMissingError as e:
            return _vision_model_missing(e, path, agent_surface(self))
        except Exception as e:
            logger.error(f"Image analysis failed: {e}", exc_info=True)
            return {
                "status": "error",
                "error": f"Image analysis failed: {str(e)}",
                "image_path": str(path),
            }

    def _answer_question_about_image(
        self, image_path: str, question: str
    ) -> Dict[str, Any]:
        """
        Answer a specific question about an image.

        Args:
            image_path: Path to image file
            question: Question to answer

        Returns:
            Dict with status, question, answer, and metadata
        """
        off = self._vision_off(image_path)
        if off:
            return off
        path = Path(image_path)
        denied = read_access_error(self, path)
        if denied:
            return denied
        not_a_file = image_file_error(path, image_path)
        if not_a_file:
            return not_a_file

        try:
            # Read image as bytes
            image_bytes = path.read_bytes()

            prompt = f"Answer this question about the image: {question}"
            reader = self._image_reader()
            refused = self._ask_to_send(reader, path, question)
            if refused:
                return refused
            answer = reader.extract_from_image(image_bytes, prompt=prompt)

            return {
                "status": "success",
                "image_path": str(path),
                "question": question,
                "answer": answer,
                "model": reader.vlm_model,
            }

        except VisionModelMissingError as e:
            return _vision_model_missing(e, path, agent_surface(self))
        except Exception as e:
            logger.error(f"Question answering failed: {e}", exc_info=True)
            return {
                "status": "error",
                "error": f"Question answering failed: {str(e)}",
                "image_path": str(path),
                "question": question,
            }

    @staticmethod
    def get_base_vlm_guidelines() -> str:
        """
        Get static VLM usage guidelines (no instance state required).

        Returns basic VLM tool usage guidelines. VLM tools are self-documenting
        via their schemas, so these guidelines are minimal.

        Returns:
            Static VLM usage guidelines
        """
        return """Vision tools are available for image analysis. Use them when users ask about images:

- analyze_image(): For detailed descriptions (composition, colors, mood, style)
- answer_question_about_image(): For specific questions about image content

``analyze_image`` accepts focus values: composition, colors, mood, details, or all.
Use ``answer_question_about_image`` for a specific question. Be flexible based
on user needs."""

    def get_vlm_system_prompt(self) -> str:
        """
        Get VLM system prompt.

        VLM prompts are static (no model-specific variations), so this just
        returns the base guidelines. Safe to call before init_vlm().

        Returns:
            VLM usage guidelines

        Example:
            def _get_system_prompt(self) -> str:
                return self.get_vlm_system_prompt()
        """
        return self.get_base_vlm_guidelines()
