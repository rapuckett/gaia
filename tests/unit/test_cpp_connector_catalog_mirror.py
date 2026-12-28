# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""gaiacpp's connector catalog ids and display names mirror Python's REGISTRY.

gaiacpp turns a server in mcp_servers.json on for the flagship unless its id is
a catalog connector, exactly as ``is_mcp_server_active`` does. A connector added
to the catalog but not to the C++ list would be switched on in gaiacpp without
the user activating it, so this fails as soon as the two differ.
"""

import re
from pathlib import Path

import gaia.connectors.catalog  # noqa: F401  # pylint: disable=unused-import
from gaia.connectors.activations import FLAGSHIP_AGENT_ID
from gaia.connectors.registry import REGISTRY

REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCE = REPO_ROOT / "cpp" / "src" / "mcp_registry.cpp"
HEADER = REPO_ROOT / "cpp" / "include" / "gaia" / "mcp_registry.h"


def _cpp_catalog() -> dict[str, str]:
    text = SOURCE.read_text(encoding="utf-8")
    body = text[text.index("kCatalog = {") : text.index("return kCatalog;")]
    return dict(re.findall(r'\{"([^"]+)", "([^"]+)"\}', body))


def test_the_cpp_catalog_matches_the_python_registry():
    cpp = _cpp_catalog()
    assert cpp, f"no entries parsed from {SOURCE}"
    assert cpp == {spec.id: spec.display_name for spec in REGISTRY.all()}, (
        "catalogEntries() in cpp/src/mcp_registry.cpp and the connector catalog "
        "(gaia.connectors.registry.REGISTRY) differ in ids or display names; "
        "mirror the change in the same commit"
    )


def _cpp_launches() -> dict[str, tuple[str, list[str], list[str]]]:
    text = SOURCE.read_text(encoding="utf-8")
    body = text[text.index("kLaunches = {") : text.index("return kLaunches;")]
    return {
        server: (
            command,
            re.findall(r'"([^"]+)"', lead),
            re.findall(r'"([^"]+)"', env),
        )
        for server, command, lead, env in re.findall(
            r'\{"([^"]+)", "([^"]+)", \{([^}]*)\}, \{([^}]*)\}\}', body
        )
    }


def _without_version(package: str) -> str:
    if "==" in package:
        return package.split("==", 1)[0]
    at = package.rfind("@")
    return package[:at] if at > 0 else package


def test_the_cpp_catalog_launches_match_the_python_registry():
    """The card names a server as the catalog's only when it launches the catalog's package."""
    expected = {}
    for spec in REGISTRY.all():
        if spec.type != "mcp_server":
            continue
        args = list(spec.mcp_args)
        package = next(i for i, arg in enumerate(args) if not arg.startswith("-"))
        lead = args[:package] + [_without_version(args[package])]
        expected[spec.id] = (spec.mcp_command, lead, list(spec.mcp_env_keys))
    cpp = _cpp_launches()
    assert cpp, f"no launches parsed from {SOURCE}"
    assert cpp == expected, (
        "catalogLaunches() in cpp/src/mcp_registry.cpp and the catalog's "
        "mcp_command / mcp_args / mcp_env_keys differ; mirror the change in the same commit"
    )


def test_the_cpp_flagship_id_matches_python():
    match = re.search(r'kFlagshipAgentId\[\] = "([^"]+)"', HEADER.read_text("utf-8"))
    assert match, f"kFlagshipAgentId not found in {HEADER}"
    assert match.group(1) == FLAGSHIP_AGENT_ID
