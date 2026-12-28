# Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
# SPDX-License-Identifier: MIT
"""Unit tests that import a hub agent package must guard the import.

The root conftest only points a hub package at this checkout when it is already
installed. Dev machines editable-install them; the CI unit job does not. An
unguarded import passes locally and fails every platform in CI.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

from tests._repo_scan import files_under, read_text

REPO_ROOT = Path(__file__).resolve().parents[2]
UNIT = REPO_ROOT / "tests" / "unit"
HUB_PACKAGES = sorted(
    {p.parent.name for p in REPO_ROOT.glob("hub/agents/*/python/*/__init__.py")}
)


def _imported_hub_packages(source: str) -> set[str]:
    if not any(package in source for package in HUB_PACKAGES):
        return set()
    found = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            names = [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
            names = [node.module]
        else:
            continue
        for name in names:
            top = name.split(".")[0]
            if top in HUB_PACKAGES:
                found.add(top)
    return found


def _guarded(package: str, test_file: Path) -> bool:
    # importorskip, a skipif on find_spec, or an ImportError handler all count.
    name = re.escape(package)
    if package == "gaia_reference":
        # This checkout-only regression package lives beside gaiapy. The root
        # conftest adds their shared source root whenever gaiapy is installed.
        # Guarding the reference alone does not guard the shipped wrapper.
        name = f"(?:{name}|gaiapy)"
    pattern = re.compile(
        rf"importorskip\(\s*['\"]{name}['\".]"
        rf"|find_spec\(\s*['\"]{name}['\"]"
        r"|except\s*\(?\s*(ImportError|ModuleNotFoundError)"
    )
    candidates = [test_file] + [
        d / "conftest.py" for d in test_file.parents if d.is_relative_to(UNIT)
    ]
    return any(c.is_file() and pattern.search(read_text(c)) for c in candidates)


def test_hub_package_imports_in_unit_tests_are_guarded():
    unguarded = []
    for path in files_under(UNIT, ".py"):
        source = read_text(path)
        for package in sorted(_imported_hub_packages(source)):
            if not _guarded(package, path):
                unguarded.append(f"{path.relative_to(REPO_ROOT)}: {package}")
    assert not unguarded, (
        "These unit tests import a hub agent package unguarded (no importorskip, "
        "find_spec skipif or ImportError handler), so they fail in CI where it "
        "isn't installed:\n  " + "\n  ".join(unguarded)
    )


def test_the_guard_catches_an_unguarded_import():
    assert _imported_hub_packages("def t():\n    from gaiapy.server import x\n") == {
        "gaiapy"
    }
    assert _imported_hub_packages("from . import gaiapy\n") == set()


def test_checkout_reference_requires_its_own_guard_or_the_wrapper(tmp_path):
    # A file each: the shared scan reads a path once.
    def source(name, text):
        path = tmp_path / name
        path.write_text(text, encoding="utf-8")
        return path

    bare = source("test_bare.py", "import gaia_reference\n")
    assert not _guarded("gaia_reference", bare)
    wrapper = source("test_wrapper.py", 'pytest.importorskip("gaiapy")\n')
    assert _guarded("gaia_reference", wrapper)
    own = source("test_own.py", 'pytest.importorskip("gaia_reference.stdio")\n')
    assert _guarded("gaia_reference", own)
    assert not _guarded("gaiapy", own)
