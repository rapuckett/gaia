// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package testguard

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

// Main runs the package's tests and exits, failing the run if a test touched
// the real GAIA folder. Every test package's TestMain calls it, or Run.
func Main(m *testing.M) { os.Exit(Run(m)) }

// Run is m.Run for a package with its own TestMain: it returns a failing code
// when a test wrote what the TUI writes under the real GAIA folder.
func Run(m *testing.M) int {
	code := m.Run()
	if err := CheckRealHome(); err != nil {
		fmt.Fprintf(os.Stderr, "FAIL\ntestguard: %v\n", err)
		if code == 0 {
			code = 1
		}
	}
	return code
}

// watched are the files, relative to a GAIA folder, the TUI writes or makes
// the daemon write. A directory covers everything under it.
var watched = []string{
	filepath.Join("logs", "gaia-tui.log"),
	"tui",
	"config.json",
	"gateway.json",
	filepath.Join("host", "flagship_program.json"),
}

var (
	realGaia []string
	before   map[string]stamp
)

type stamp struct {
	size int64
	mod  time.Time
}

// snapshot stamps every watched file under dirs; a missing one has no entry.
func snapshot(dirs []string) map[string]stamp {
	out := map[string]stamp{}
	for _, dir := range dirs {
		for _, rel := range watched {
			_ = filepath.WalkDir(filepath.Join(dir, rel), func(path string, d fs.DirEntry, err error) error {
				if err != nil || d.IsDir() {
					return nil
				}
				if info, err := d.Info(); err == nil {
					out[path] = stamp{size: info.Size(), mod: info.ModTime()}
				}
				return nil
			})
		}
	}
	return out
}

// CheckRealHome reports each watched file under the real GAIA folder that
// appeared, changed or vanished since the test binary started.
func CheckRealHome() error {
	if os.Getenv(OptInEnv) == "1" || before == nil {
		return nil
	}
	after := snapshot(realGaia)
	var touched []string
	for path, was := range before {
		if now, ok := after[path]; !ok || now != was {
			touched = append(touched, path)
		}
	}
	for path := range after {
		if _, ok := before[path]; !ok {
			touched = append(touched, path)
		}
	}
	if len(touched) == 0 {
		return nil
	}
	sort.Strings(touched)
	return fmt.Errorf("a test wrote the real GAIA folder (%s): %s. Tests run on a temp HOME "+
		"with every GAIA path override cleared; find the test that resolved a path another way "+
		"and point it at t.TempDir(). A GAIA app running beside the tests can also change "+
		"these files: rerun with it closed to rule that out",
		strings.Join(realGaia, ", "), strings.Join(touched, ", "))
}
