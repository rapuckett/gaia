// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package components

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

const webuiSrc = "../../../../src/gaia/apps/webui/src"

// The Agent UI's whole-sentence titles (PLAIN_TITLES in permissionPrompts.core.ts,
// worded in en.ts) are the source; the TUI's table may not drift from them.
func agentUITitles(t *testing.T) map[string]string {
	t.Helper()
	read := func(rel string) string {
		raw, err := os.ReadFile(filepath.Join(webuiSrc, rel))
		if err != nil {
			t.Fatalf("read %s: %v", rel, err)
		}
		return string(raw)
	}
	core := read("utils/permissionPrompts.core.ts")
	start := strings.Index(core, "export const PLAIN_TITLES")
	end := strings.Index(core[start:], "\n};")
	if start < 0 || end < 0 {
		t.Fatal("PLAIN_TITLES not found in permissionPrompts.core.ts")
	}
	en := read("i18n/locales/en.ts")
	pair := regexp.MustCompile(`(?m)^\s*'?([A-Za-z0-9_/-]+)'?: '(prompt\.title\.[A-Za-z_]+)',`)
	out := map[string]string{}
	for _, m := range pair.FindAllStringSubmatch(core[start:start+end], -1) {
		text := regexp.MustCompile(`'` + regexp.QuoteMeta(m[2]) + `': (?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")`).FindStringSubmatch(en)
		if text == nil {
			t.Fatalf("%s has no English text in en.ts", m[2])
		}
		out[m[1]] = strings.ReplaceAll(text[1]+text[2], `\"`, `"`)
	}
	if len(out) < 40 {
		t.Fatalf("read only %d titles from PLAIN_TITLES", len(out))
	}
	return out
}

func TestActionTitlesMatchTheAgentUI(t *testing.T) {
	for tool, want := range agentUITitles(t) {
		if got := ActionTitle(tool); got != want {
			t.Errorf("ActionTitle(%q) = %q, the Agent UI asks %q", tool, got, want)
		}
	}
}

func TestAnUnlistedToolAsksTheSharedSentence(t *testing.T) {
	if got := ActionTitle("frob_widget"); got != "Allow GAIA to use this tool?" {
		t.Errorf("ActionTitle(frob_widget) = %q", got)
	}
	if got := ActionTitle("mcp_tide_tide_height"); strings.Contains(got, "_") || strings.HasPrefix(got, "Allow ") {
		t.Errorf("a connector tool asks %q", got)
	}
}
