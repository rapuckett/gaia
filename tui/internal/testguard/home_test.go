// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package testguard

import (
	"os"
	"os/exec"
	"os/user"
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
	u, err := user.Current()
	if err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command("sh", "-c", `printf %s "$HOME"`).Output()
	if err != nil {
		t.Fatal(err)
	}
	if got := string(out); got == u.HomeDir || !strings.Contains(got, "gaia-tui-test-home-") {
		t.Errorf("child HOME = %q, want a temp dir (real home %q)", got, u.HomeDir)
	}
	home, _ := os.UserHomeDir()
	if home == u.HomeDir || !strings.Contains(home, "gaia-tui-test-home-") {
		t.Errorf("os.UserHomeDir() = %q, want a temp dir", home)
	}
	if g := os.Getenv("GAIA_HOME"); g != "" && !strings.HasPrefix(g, home) {
		t.Errorf("GAIA_HOME = %q, want unset or under the temp home", g)
	}
}
