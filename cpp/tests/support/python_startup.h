// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

#pragma once

#include "gaia/approval_text.h"

namespace testsupport {

/// The probe every test starts with: no Python on PATH, no user start-up files, nothing writable.
gaia::PythonStartupProbe fixedPythonStartup();

/// Sets `probe` for one test and puts the fixed one back after.
struct PythonStartupFor {
    explicit PythonStartupFor(gaia::PythonStartupProbe probe);
    ~PythonStartupFor();
    PythonStartupFor(const PythonStartupFor&) = delete;
    PythonStartupFor& operator=(const PythonStartupFor&) = delete;
};

}  // namespace testsupport
