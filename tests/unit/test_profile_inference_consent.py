# Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""The shared profile scan reads a source only while System discovery is on."""

import pytest

from gaia.agents.base import profile_inference
from gaia.agents.base.profile_inference import DiscoveryConsentOff, collect_sections


class _Discovery:
    """Records every scanner called; `off_after` turns consent off inside one."""

    def __init__(self, consent, off_after=None):
        self.read = []
        self._consent = consent
        self._off_after = off_after

    def __getattr__(self, name):
        if not name.startswith("scan_"):
            raise AttributeError(name)

        def scanner(*_a, **_k):
            self.read.append(name)
            if name == self._off_after:
                self._consent["on"] = False
            return []

        return scanner


class _EmptyStore:
    def get_by_category(self, *_a, **_k):
        return []

    def close(self):
        pass


@pytest.fixture
def consent(monkeypatch):
    state = {"on": True}
    monkeypatch.setattr(
        "gaia.agents.base.memory._system_context_is_enabled", lambda: state["on"]
    )
    # Every source runs, whatever the host, so the order is the same everywhere.
    monkeypatch.setattr(
        "gaia.agents.base.discovery.covered_by_twin", lambda _key: False
    )
    monkeypatch.setattr(
        "gaia.agents.base.discovery.unsupported_reason", lambda _key: None
    )
    return state


def _run(discovery, **kw):
    sections = []
    lines = collect_sections(
        discovery,
        sections,
        include_browser=kw.get("include_browser", True),
        include_personal_files=kw.get("include_personal_files", True),
        on_failure=lambda key, exc: f"{key} failed: {exc}",
    )
    return list(lines), sections


def test_consent_off_reads_no_source(consent):
    consent["on"] = False
    discovery = _Discovery(consent)

    with pytest.raises(DiscoveryConsentOff):
        _run(discovery)

    assert discovery.read == []


def test_consent_withdrawn_mid_scan_stops_before_the_next_source(consent):
    """The two app-usage scans run back to back; the second must not run."""
    discovery = _Discovery(consent, off_after="scan_windows_userassist")

    with pytest.raises(DiscoveryConsentOff):
        _run(discovery)

    assert discovery.read[-1] == "scan_windows_userassist"
    for later in (
        "scan_macos_app_usage",
        "scan_git_identity",
        "scan_project_manifests",
    ):
        assert later not in discovery.read


def test_consent_on_reads_every_requested_source(consent):
    discovery = _Discovery(consent)

    _run(discovery)

    assert discovery.read == [
        "scan_browser_history",
        "scan_installed_apps",
        "scan_recent_file_types",
        "scan_gaming_and_media",
        "scan_personal_files",
        "scan_windows_userassist",
        "scan_macos_app_usage",
        "scan_git_identity",
        "scan_project_manifests",
    ]


def test_a_failing_scanner_cannot_swallow_the_consent_check(consent):
    """The check sits outside the scanner's error handling."""
    consent["on"] = False
    items, message = None, None
    with pytest.raises(DiscoveryConsentOff):
        items, message = profile_inference.scan_or_reason(
            "installed_apps", lambda: [], lambda key, exc: "failed"
        )
    assert (items, message) == (None, None)


def test_cli_infer_refuses_before_reading_or_asking(consent, monkeypatch):
    """`gaia memory bootstrap --infer` checks consent before any prompt or scan."""
    from gaia import cli
    from gaia.agents.base import discovery as discovery_mod

    consent["on"] = False
    made = []
    monkeypatch.setattr(
        discovery_mod, "SystemDiscovery", lambda: made.append(1) or _Discovery(consent)
    )
    monkeypatch.setattr(
        cli, "_local_inference_model", lambda: pytest.fail("model looked up")
    )
    monkeypatch.setattr(
        "builtins.input", lambda *_a: pytest.fail("asked before checking consent")
    )

    monkeypatch.setattr("gaia.agents.base.memory_store.MemoryStore", _EmptyStore)

    with pytest.raises(DiscoveryConsentOff):
        cli._bootstrap_infer()

    assert made == []


def test_cli_infer_sends_nothing_when_consent_ends_during_the_scan(
    consent, monkeypatch
):
    """Consent withdrawn in the last scan: the model is never called."""
    from gaia import cli
    from gaia.agents.base import discovery as discovery_mod

    class _FoundSomething(_Discovery):
        def scan_recent_file_types(self, *_a, **_k):
            self.read.append("scan_recent_file_types")
            return [{"content": ".py files: 40"}]

    found = _FoundSomething(consent, off_after="scan_project_manifests")
    monkeypatch.setattr(discovery_mod, "SystemDiscovery", lambda: found)
    monkeypatch.setattr(cli, "_local_inference_model", lambda: "Qwen4-35B-A3B-GGUF")
    monkeypatch.setattr("builtins.input", lambda *_a: "y")
    monkeypatch.setattr(cli, "create_client", lambda **_k: pytest.fail("model called"))
    monkeypatch.setattr("gaia.agents.base.memory_store.MemoryStore", _EmptyStore)

    with pytest.raises(DiscoveryConsentOff):
        cli._bootstrap_infer()

    assert found.read[-1] == "scan_project_manifests"
