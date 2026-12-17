// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package gaiaautomation

import (
	"testing"

	"github.com/amd/gaia/tui/internal/testguard"
)

// TestMain runs the package on a temp home; see internal/testguard.
func TestMain(m *testing.M) { testguard.Main(m) }
