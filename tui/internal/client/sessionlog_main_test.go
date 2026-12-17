// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package client

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/amd/gaia/tui/internal/control"
	"github.com/amd/gaia/tui/internal/daemon"
	"github.com/amd/gaia/tui/internal/lemonade"
	"github.com/amd/gaia/tui/internal/testguard"
)

// TestMain points the session log and the GAIA and daemon homes at a temp dir,
// and stops Lemonade detection probing a real port: a test run must not read or
// write the developer's own ~/.gaia, or behave differently on a machine without one.
func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "gaia-tui-log-")
	if err != nil {
		panic(err)
	}
	os.Setenv(control.EnvHome, dir)
	os.Setenv("GAIA_HOME", dir)
	os.Setenv(daemon.EnvHome, filepath.Join(dir, "daemon"))
	lemonade.LocalPorts = nil
	// Automatic features follow this PC's RAM; pin it so a test that saves no
	// mode runs Full on every machine.
	os.Setenv("GAIA_HARNESS_RAM_GB", "64")
	// The agent programs these tests name are fakes that print no --help.
	StubGaiacppFlagsForTest()
	code := testguard.Run(m)
	control.CloseLog()
	os.RemoveAll(dir)
	os.Exit(code)
}
