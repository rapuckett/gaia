// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package testguard

import (
	"os"
	"os/exec"
	"runtime"
	"strings"
	"testing"
)

func TestChildrenRunOnTempHome(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses sh")
	}
	if os.Getenv(OptInEnv) == "1" {
		t.Skip("opted in to real services")
	}
	if realHome == "" {
		t.Fatal("isolateHome did not run")
	}
	out, err := exec.Command("sh", "-c", `printf %s "$HOME"`).Output()
	if err != nil {
		t.Fatal(err)
	}
	if got := string(out); got == realHome || !strings.Contains(got, "gaia-tui-test-home-") {
		t.Errorf("child HOME = %q, want a temp dir (real home %q)", got, realHome)
	}
	home, _ := os.UserHomeDir()
	if home == realHome || !strings.Contains(home, "gaia-tui-test-home-") {
		t.Errorf("os.UserHomeDir() = %q, want a temp dir", home)
	}
	if g := os.Getenv("GAIA_HOME"); g != "" && !strings.HasPrefix(g, home) {
		t.Errorf("GAIA_HOME = %q, want unset or under the temp home", g)
	}
}
