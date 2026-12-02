# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT

"""--fake-voice serves a scripted voice session on the real voice route, with no Lemonade."""

import json

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import gaia.voice.session as session_mod
from gaia.audio import lemonade_tts
from gaia.testing import dev_backend, fake_voice
from gaia.ui.routers import voice
from gaia.voice.lemonade import LemonadeTarget


class _NoTTS:
    def __init__(self, *_args, **_kwargs):
        pass


@pytest.fixture
def client(monkeypatch):
    # Restored after the test, since install() replaces it for the whole process.
    monkeypatch.setattr(session_mod, "VoiceSession", session_mod.VoiceSession)
    fake_voice.install()
    monkeypatch.setattr(
        voice,
        "resolve_target",
        lambda: LemonadeTarget("http://127.0.0.1:13305/api/v1", None),
    )
    monkeypatch.setattr(lemonade_tts, "LemonadeTTSClient", _NoTTS)
    application = FastAPI()
    application.include_router(voice.router)
    return TestClient(
        application, headers={"X-Gaia-UI": "1"}, client=("127.0.0.1", 50000)
    )


def _mic_second():
    frame = np.full(1600, 1000, dtype="<i2").tobytes()
    return [frame] * 10


def test_voice_hears_a_second_then_speaks_a_tone(client):
    with client.websocket_connect("/api/voice/session") as ws:
        ws.send_text(
            json.dumps({"type": "start", "purpose": "voice", "language": "en"})
        )
        assert ws.receive_json() == {
            "type": "ready",
            "purpose": "voice",
            "asr_model": "fake",
            "speech": True,
        }
        for frame in _mic_second():
            ws.send_bytes(frame)
        seen = [ws.receive_json()["type"] for _ in range(4)]
        assert seen == ["speech_started", "speech_stopped", "final", "speaking"]
        speech = [ws.receive_bytes() for _ in range(10)]
        assert all(len(chunk) == fake_voice.FRAME_BYTES for chunk in speech)
        assert b"".join(speech) == fake_voice.tone()
        assert ws.receive_json() == {"type": "speaking_done"}
        ws.send_text(json.dumps({"type": "playback", "on": True}))
        ws.send_text(json.dumps({"type": "interrupt"}))
        assert ws.receive_json() == {"type": "flush"}
        ws.send_text(json.dumps({"type": "stop"}))
        assert ws.receive_json() == {"type": "closed"}


def test_dictation_hears_but_never_speaks(client):
    with client.websocket_connect("/api/voice/session") as ws:
        ws.send_text(json.dumps({"type": "start", "purpose": "dictation"}))
        assert ws.receive_json()["speech"] is False
        for frame in _mic_second():
            ws.send_bytes(frame)
        seen = [ws.receive_json() for _ in range(3)]
        assert seen[-1] == {"type": "final", "text": fake_voice.HEARD_TEXT}
        ws.send_text(json.dumps({"type": "stop"}))
        assert ws.receive_json() == {"type": "closed"}


def test_the_flag_reaches_run(monkeypatch, tmp_path):
    got = {}

    def record(*_args, **kwargs):
        got["fake_voice"] = kwargs.get("fake_voice")
        return 0

    monkeypatch.setattr(dev_backend, "run", record)
    home = tmp_path / "home"
    home.mkdir()
    assert (
        dev_backend.main(["--port", "4210", "--home", str(home), "--fake-voice"]) == 0
    )
    assert got["fake_voice"] is True
