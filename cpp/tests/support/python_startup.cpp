// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT
//
// Script cards judge the Python a command starts by this machine's PATH, the user's site-packages
// and who may write the interpreter. Tests get one fixed answer: no Python on PATH, no start-up
// files, nothing writable. A test of those checks sets its own probe and puts this one back.

#include <gtest/gtest.h>

#include "python_startup.h"

namespace testsupport {

gaia::PythonStartupProbe fixedPythonStartup() {
    gaia::PythonStartupProbe probe;
    probe.writable = [](const std::string&) { return false; };
    probe.userSiteBases = std::vector<std::string>{};
    probe.searchPath = "/gaia-tests-no-python-here";
    return probe;
}

PythonStartupFor::PythonStartupFor(gaia::PythonStartupProbe probe) {
    gaia::setPythonStartupProbeForTesting(std::move(probe));
}

PythonStartupFor::~PythonStartupFor() { gaia::setPythonStartupProbeForTesting(fixedPythonStartup()); }

}  // namespace testsupport

namespace {

class PythonStartupFixed : public ::testing::Environment {
public:
    void SetUp() override { gaia::setPythonStartupProbeForTesting(testsupport::fixedPythonStartup()); }
    void TearDown() override { gaia::setPythonStartupProbeForTesting({}); }
};

[[maybe_unused]] const auto* const kPythonStartupFixed = ::testing::AddGlobalTestEnvironment(new PythonStartupFixed);

}  // namespace
