// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package testguard

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestRefusesRealLemonadeAndDaemon(t *testing.T) {
	t.Setenv(OptInEnv, "")
	realPorts[54321] = "the GAIA daemon" // stands in for the port in the real instance.json
	defer delete(realPorts, 54321)

	for _, addr := range []string{"localhost:13305", "127.0.0.1:13305", "[::1]:13305", "127.0.0.1:54321"} {
		err := Refusal("tcp", addr)
		if err == nil {
			t.Fatalf("dial to %s was allowed", addr)
		}
		if !strings.Contains(err.Error(), "TestRefusesRealLemonadeAndDaemon") || !strings.Contains(err.Error(), OptInEnv) {
			t.Errorf("refusal for %s does not name the test and the fix: %v", addr, err)
		}
	}
}

func TestDefaultTransportRefusesRealLemonade(t *testing.T) {
	t.Setenv(OptInEnv, "")
	var got error
	prev := onRefusal
	onRefusal = func(err error) { got = err }
	defer func() { onRefusal = prev }()
	if resp, err := http.Get("http://127.0.0.1:13305/api/v1/health"); err == nil {
		resp.Body.Close()
		t.Fatal("http.Get reached the real Lemonade port")
	}
	if got == nil || !strings.Contains(got.Error(), "TestDefaultTransportRefusesRealLemonade") {
		t.Fatalf("refusal missing or does not name the test: %v", got)
	}
}

func TestAllowsHTTPTestServerAndOptIn(t *testing.T) {
	t.Setenv(OptInEnv, "")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	defer srv.Close()
	resp, err := http.Get(srv.URL)
	if err != nil {
		t.Fatalf("httptest server was refused: %v", err)
	}
	resp.Body.Close()

	t.Setenv(OptInEnv, "1")
	if err := Refusal("tcp", "127.0.0.1:13305"); err != nil {
		t.Errorf("opt-in did not allow the dial: %v", err)
	}
}

// TestMain holds the guard to its own rule.
func TestMain(m *testing.M) { Main(m) }

// testMainCall is how a test package's TestMain runs its tests through the guard.
var testMainCall = regexp.MustCompile(`\btestguard\.(Main|Run)\(m\)`)

// Every test package runs through Main or Run, so a package added later cannot
// skip the temp home or the real-folder check, and none calls m.Run itself.
func TestEveryTestPackageRunsThroughTheGuard(t *testing.T) {
	root := filepath.Join("..", "..")
	var missing, bare []string
	for _, top := range []string{"internal", "test", "cmd"} {
		_ = filepath.Walk(filepath.Join(root, top), func(path string, info os.FileInfo, err error) error {
			if err != nil || !info.IsDir() {
				return nil
			}
			tests, _ := filepath.Glob(filepath.Join(path, "*_test.go"))
			// netguard can't import the guard: the guard imports it.
			if len(tests) == 0 || filepath.Base(path) == "testguard" || filepath.Base(path) == "netguard" {
				return nil
			}
			found := false
			for _, f := range tests {
				raw, err := os.ReadFile(f)
				if err != nil {
					t.Fatal(err)
				}
				if testMainCall.Match(raw) {
					found = true
				}
				if strings.Contains(string(raw), "m.Run()") {
					bare = append(bare, f)
				}
			}
			if !found {
				missing = append(missing, path)
			}
			return nil
		})
	}
	if len(missing) > 0 {
		t.Errorf("test packages whose TestMain does not run through the guard "+
			"(add guard_test.go with `func TestMain(m *testing.M) { testguard.Main(m) }`, "+
			"or call testguard.Run(m) from the package's own TestMain): %v", missing)
	}
	if len(bare) > 0 {
		t.Errorf("TestMain calls m.Run() directly, skipping the real-folder check; "+
			"call testguard.Run(m) instead: %v", bare)
	}
}

// The guard clears every override that could point a path or an address at
// the developer's own GAIA, so all of them follow the temp HOME.
func TestRedirectsAreCleared(t *testing.T) {
	if os.Getenv(OptInEnv) == "1" {
		t.Skip("opted in to real services")
	}
	for _, name := range redirectEnv {
		if v, ok := os.LookupEnv(name); ok {
			t.Errorf("%s = %q survived the guard", name, v)
		}
	}
	if os.Getenv(realGaiaEnv) == "" {
		t.Errorf("%s is not passed to child test binaries", realGaiaEnv)
	}
}

// A write to a watched file under the real GAIA folder fails the run, and
// names the file.
func TestCheckRealHomeCatchesAWrite(t *testing.T) {
	fake := t.TempDir()
	prevGaia, prevBefore := realGaia, before
	t.Cleanup(func() { realGaia, before = prevGaia, prevBefore })
	realGaia = []string{fake}
	logs := filepath.Join(fake, "logs")
	if err := os.MkdirAll(logs, 0o700); err != nil {
		t.Fatal(err)
	}
	before = snapshot(realGaia)
	if err := CheckRealHome(); err != nil {
		t.Fatalf("an untouched folder failed the check: %v", err)
	}
	log := filepath.Join(logs, "gaia-tui.log")
	if err := os.WriteFile(log, []byte("test: no daemon\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	err := CheckRealHome()
	if err == nil || !strings.Contains(err.Error(), log) {
		t.Fatalf("a new TUI log under the real folder was not reported: %v", err)
	}
	before = snapshot(realGaia)
	pin := filepath.Join(fake, "host", "flagship_program.json")
	if err := os.MkdirAll(filepath.Dir(pin), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(pin, []byte(`{"program":"gaiapy"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := CheckRealHome(); err == nil || !strings.Contains(err.Error(), pin) {
		t.Fatalf("a flagship pin under the real folder was not reported: %v", err)
	}
}
