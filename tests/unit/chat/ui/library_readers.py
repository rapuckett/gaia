# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""A model server that counts what each model is sent, and files that hold images."""

from __future__ import annotations

import io
import json
from contextlib import nullcontext

from PIL import Image, ImageDraw

# Imported before install() swaps LemonadeClient: a module first imported while
# the fake is in place would keep it for every later test.
import gaia.llm.cloud_keys  # noqa: F401
import gaia.llm.gateway  # noqa: F401
import gaia.llm.lemonade_client as lemonade_client
from gaia.config import GaiaConfig

HERE = lemonade_client.DEFAULT_MODEL_NAME
CLOUD_A = "fireworks.vision-a"
CLOUD_B = "amd.vision-b"
#: Another model of the provider that runs CLOUD_A.
CLOUD_A2 = "fireworks.vision-c"


def catalog():
    def cloud(model):
        return {
            "id": model,
            "recipe": "cloud",
            "cloud_provider": model.split(".")[0],
            "labels": ["vision"],
            "downloaded": True,
        }

    # Indexing checks the server lists a downloaded local embedder first.
    embedders = [
        {"id": m, "recipe": "llamacpp", "labels": ["embeddings"], "downloaded": True}
        for m in sorted(lemonade_client.EMBEDDER_MODELS)
    ]
    return [
        {"id": HERE, "recipe": "llamacpp", "labels": ["vision"], "downloaded": True},
        cloud(CLOUD_A),
        cloud(CLOUD_B),
        cloud(CLOUD_A2),
        *embedders,
    ]


_IDS = {HERE, CLOUD_A, CLOUD_B, CLOUD_A2}


class Requests:
    """Every request a model was sent, in order."""

    def __init__(self):
        self.images = []
        self.others = []
        #: Called with the model after each image it is sent.
        self.on_image = lambda _model: None
        self.embedder_down = False

    def to_cloud(self):
        """Every request, of any kind, that named a model off this PC."""
        return [m for m in self.images + self.others if m != HERE and m in _IDS]


def install(monkeypatch) -> Requests:
    sent = Requests()

    class _Server:
        def __init__(self, *_a, **_k):
            self.base_url = "http://127.0.0.1:9/api/v1"

        def credential_base_url(self):
            return self.base_url

        def list_models(self, **_k):
            return {"data": catalog()}

        def health_check(self):
            return {"all_models_loaded": []}

        def get_system_info(self, **_k):
            return {}

        def ensure_model_downloaded(self, *_a, **_k):
            return True

        def is_users_server(self):
            return True

        def load_model(self, *_a, **_k):
            if sent.embedder_down:
                raise lemonade_client.LemonadeServerDownError("not reachable")
            return {}

        def unload_model(self, *_a, **_k):
            return {}

        def embeddings(self, texts, model=None, **_k):
            sent.others.append(model)
            return {
                "data": [
                    {"embedding": [1.0, 0.5], "index": i} for i, _ in enumerate(texts)
                ]
            }

        def completions(self, model=None, **_k):
            sent.others.append(model)
            return {"choices": [{"text": "[10]"}]}

        def chat_completions(self, model=None, messages=(), **_k):
            parts = [p for m in messages for p in m["content"] if isinstance(p, dict)]
            if any(p.get("type") == "image_url" for p in parts):
                sent.images.append(model)
                sent.on_image(model)
            else:
                sent.others.append(model)
            return {"choices": [{"message": {"content": "text read from the image"}}]}

    monkeypatch.setattr(lemonade_client, "LemonadeClient", _Server)
    monkeypatch.setattr(
        lemonade_client,
        "_CLOUD_MODELS",
        {m["id"]: m for m in catalog() if m["recipe"] == "cloud"},
    )
    monkeypatch.setattr(
        "gaia.daemon.broker_client.model_lease", lambda *_a, **_k: nullcontext()
    )
    return sent


def configure(**settings):
    """Write config.json; ``last_model`` is the chat model, which reads images too."""
    path = GaiaConfig.config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"default_model": HERE, **settings}), encoding="utf-8")


def picture(text="scan"):
    image = Image.new("RGB", (600, 800), "white")
    ImageDraw.Draw(image).text((40, 40), text, fill="black")
    return image


def pdf(path, *, text="Typed words", scans=1):
    """A PDF with a typed page (none when *text* is empty) and *scans* scanned ones."""
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas

    c = canvas.Canvas(str(path))
    if text:
        for line in range(20):
            c.drawString(50, 780 - line * 20, f"{text}, sentence number {line}.")
        c.showPage()
    for number in range(scans):
        png = io.BytesIO()
        picture(f"{path.name} {text} scan {number}").save(png, "PNG")
        png.seek(0)
        c.drawImage(ImageReader(png), 0, 0, 500, 700)
        c.showPage()
    c.save()
    return path
