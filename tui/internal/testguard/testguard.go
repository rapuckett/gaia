// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Package testguard stops TUI tests from reaching the developer's real GAIA
// daemon or real Lemonade. Every test package's TestMain runs through Main or
// Run; TestEveryTestPackageRunsThroughTheGuard keeps new packages honest.
// It also gives the test process and every child it spawns a temp home with no
// GAIA path or address overrides, so a real gaia CLI run by a test never opens
// the developer's ~/.gaia, and fails the run if a test wrote there anyway.
// It imports nothing from this module so in-package tests can use it freely.
// It guards TCP loopback only: the TUI reaches the daemon and Lemonade over TCP, never a unix socket.
package testguard

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/amd/gaia/tui/internal/netguard"
)

// OptInEnv lets a test that truly needs the real services run.
const OptInEnv = "GAIA_TEST_REAL_SERVICES"

const lemonadeDefaultPort = 13305

// realPorts maps each fixed real-service port to what it is.
var realPorts = map[int]string{lemonadeDefaultPort: "Lemonade"}

func init() {
	// A test binary run by another test inherits a temp home: its real one is the parent's.
	gaiaDirs := realGaiaDirs()
	for _, gaia := range gaiaDirs {
		addPort(filepath.Join(gaia, "host", "instance.json"), "GAIA daemon")
		addPort(filepath.Join(gaia, "lemonade", "state.json"), "GAIA's embedded Lemonade")
	}
	install()
	if os.Getenv(OptInEnv) != "1" {
		isolateHome(gaiaDirs)
	}
}

// realGaiaEnv carries the real GAIA folders to test binaries a test starts.
const realGaiaEnv = "GAIA_TESTGUARD_REAL_GAIA"

// realGaiaDirs are the GAIA folders this run must never touch: ~/.gaia and any
// GAIA_HOME this process started with. Read before anything repoints them.
func realGaiaDirs() []string {
	if inherited := os.Getenv(realGaiaEnv); inherited != "" {
		return filepath.SplitList(inherited)
	}
	var dirs []string
	if home, err := os.UserHomeDir(); err == nil {
		dirs = append(dirs, filepath.Join(home, ".gaia"))
	}
	if env := strings.TrimSpace(os.Getenv("GAIA_HOME")); env != "" {
		if dir := filepath.Clean(os.ExpandEnv(env)); len(dirs) == 0 || dir != dirs[0] {
			dirs = append(dirs, dir)
		}
	}
	return dirs
}

// redirectEnv names every variable that moves a GAIA path or address off HOME.
// The guard unsets each, so paths follow the temp HOME and addresses fall back
// to their defaults, which Refusal stops. A test that needs one sets its own.
var redirectEnv = []string{
	"GAIA_HOME", "GAIA_CONFIG_DIR", "GAIA_CONFIG_FILE", "GAIA_POLICY_FILE",
	"GAIA_DAEMON_HOME", "GAIA_TUI_HOME", "GAIA_GATEWAY_FILE", "GAIA_HISTORY_FILE",
	"LEMONADE_BASE_URL", "LEMONADE_API_KEY", "GAIA_LEMONADE_EMBEDDED", "GAIA_BASE_URL", "GAIA_API_KEY",
	"XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME",
}

// realHome is the home this process started with, before isolateHome replaced it.
var realHome string

// isolateHome points HOME at a temp dir and clears every GAIA path and address
// override: a test that starts the chat model runs the installed gaia CLI, which
// would write the real ~/.gaia.
func isolateHome(gaiaDirs []string) {
	var err error
	realHome, err = os.UserHomeDir()
	if err != nil {
		panic("testguard: cannot find the real home to pin Go's caches: " + err.Error())
	}
	// Pin Go's own locations while HOME is still real, so `go build` in a test keeps them.
	if os.Getenv("GOCACHE") == "" {
		if d, err := os.UserCacheDir(); err == nil {
			os.Setenv("GOCACHE", filepath.Join(d, "go-build"))
		}
	}
	if os.Getenv("GOPATH") == "" {
		os.Setenv("GOPATH", filepath.Join(realHome, "go"))
	}
	if os.Getenv("GOMODCACHE") == "" {
		os.Setenv("GOMODCACHE", filepath.Join(filepath.SplitList(os.Getenv("GOPATH"))[0], "pkg", "mod"))
	}
	if os.Getenv("GOENV") == "" {
		if d, err := os.UserConfigDir(); err == nil {
			os.Setenv("GOENV", filepath.Join(d, "go", "env"))
		}
	}
	parent := HomesDir()
	if err := os.MkdirAll(parent, 0o700); err != nil {
		panic("testguard: cannot make the temp homes dir for the tests: " + err.Error())
	}
	cutoff := time.Now().Add(-staleHomeAge)
	pruneOld(parent, func(n string) bool { return strings.HasPrefix(n, homePrefix) }, cutoff)
	pruneOld(os.TempDir(), func(n string) bool { return strings.HasPrefix(n, legacyHomePrefix) }, cutoff)
	tmp, err := os.MkdirTemp(parent, homePrefix)
	if err != nil {
		panic("testguard: cannot make a temp home for the tests: " + err.Error())
	}
	os.Setenv("HOME", tmp)
	if runtime.GOOS == "windows" {
		os.Setenv("USERPROFILE", tmp)
	}
	// A child test binary keeps what its parent test set: the parent already cleared the developer's own.
	if os.Getenv(realGaiaEnv) == "" {
		for _, name := range redirectEnv {
			os.Unsetenv(name)
		}
	}
	os.Setenv(realGaiaEnv, strings.Join(gaiaDirs, string(filepath.ListSeparator)))
	realGaia = gaiaDirs
	before = snapshot(gaiaDirs)
}

// HomesDir is the one parent of every test process's temp home.
func HomesDir() string { return filepath.Join(os.TempDir(), "gaia-tui-test-homes") }

const (
	homePrefix       = "home-"
	legacyHomePrefix = "gaia-tui-test-home-"
	// A live test binary never runs this long, so no running package's home is removed.
	staleHomeAge = 6 * time.Hour
)

// pruneOld removes entries of dir that match and were last modified before cutoff.
// Housekeeping only: errors are ignored so they never fail a test run.
func pruneOld(dir string, match func(name string) bool, cutoff time.Time) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if !e.IsDir() || !match(e.Name()) {
			continue
		}
		if info, err := e.Info(); err == nil && info.ModTime().Before(cutoff) {
			_ = os.RemoveAll(filepath.Join(dir, e.Name()))
		}
	}
}

func addPort(path, what string) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var rec struct {
		Port int `json:"port"`
	}
	if json.Unmarshal(raw, &rec) == nil && rec.Port > 0 && rec.Port <= 65535 {
		realPorts[rec.Port] = what
	}
}

// onRefusal panics by default: transport goroutines dial off the test's own
// stack, and a panic cannot be swallowed by the caller's error handling.
var onRefusal = func(err error) { panic(err.Error()) }

func install() {
	netguard.Check = func(network, addr string) error {
		if err := Refusal(network, addr); err != nil {
			onRefusal(err)
			return err
		}
		return nil
	}
	if t, ok := http.DefaultTransport.(*http.Transport); ok {
		t.DialContext = netguard.DialContext(&net.Dialer{})
	}
}

// Refusal returns the error for a dial to a real service, or nil to allow it.
func Refusal(network, addr string) error {
	if os.Getenv(OptInEnv) == "1" || !strings.HasPrefix(network, "tcp") {
		return nil
	}
	host, portStr, err := net.SplitHostPort(addr)
	if err != nil {
		return nil
	}
	port, err := strconv.Atoi(portStr)
	if err != nil {
		return nil
	}
	what, real := realPorts[port]
	if !real || !isLocal(host) {
		return nil
	}
	return fmt.Errorf("%s dialed the real %s at %s. Use an httptest server or a stub "+
		"(lemonade.StubDaemonTargetForTest, daemon.StubDefaultStartForTest, "+
		"lemonade.StubEnsureEmbeddedForTest, setupapitest) and point GAIA_HOME and %s at a temp dir. "+
		"A test that truly needs the real service runs with %s=1",
		testName(), what, addr, "GAIA_DAEMON_HOME", OptInEnv)
}

func isLocal(host string) bool {
	switch strings.ToLower(host) {
	case "localhost", "127.0.0.1", "::1", "0.0.0.0", "":
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// testName names the Test functions running in this binary, found on every
// goroutine's stack (a transport dials off the test's own goroutine).
func testName() string {
	buf := make([]byte, 1<<20)
	buf = buf[:runtime.Stack(buf, true)]
	seen := map[string]bool{}
	var names []string
	for _, m := range testFrame.FindAllSubmatch(buf, -1) {
		if n := string(m[1]); !seen[n] {
			seen[n] = true
			names = append(names, n)
		}
	}
	switch len(names) {
	case 0:
		return "A test in " + filepath.Base(os.Args[0])
	case 1:
		return names[0]
	}
	return "One of " + strings.Join(names, ", ")
}

var testFrame = regexp.MustCompile(`(?m)^[\w./-]+\.(Test\w+)\(`)
