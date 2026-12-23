// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package components

import (
	"fmt"
	"github.com/charmbracelet/lipgloss"
	"github.com/muesli/termenv"
	"os"
	"path/filepath"
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"
)

func denyOnlyModel(truncated bool) ConfirmationModel {
	return NewConfirmationModel("r1", "run_shell", "rm big", "").
		WithLiveChannel("c1", "rm").
		WithArgsTruncated(truncated)
}

func keyRunes(s string) tea.KeyMsg { return tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune(s)} }

func TestTruncatedRequestOffersDenyOnly(t *testing.T) {
	view := ansi.Strip(denyOnlyModel(true).View())
	if !strings.Contains(view, "Part of this request is too long to show") || !strings.Contains(view, "deny") {
		t.Fatalf("missing note or deny key:\n%s", view)
	}
	for _, bad := range []string{"always", "once"} {
		if strings.Contains(view, bad) {
			t.Fatalf("deny-only prompt offers %q:\n%s", bad, view)
		}
	}
}

func TestTruncatedNoteSitsUnderTheTitleAboveTheBody(t *testing.T) {
	m := NewConfirmationModel("r1", "run_shell", "THE-BODY-TEXT", "").
		WithLiveChannel("c1", "rm").WithArgsTruncated(true)
	view := ansi.Strip(m.View())
	title, note, body := strings.Index(view, "Allow"), strings.Index(view, "Part of this request"), strings.Index(view, "THE-BODY-TEXT")
	if !(title >= 0 && title < note && note < body) {
		t.Fatalf("order title=%d note=%d body=%d:\n%s", title, note, body, view)
	}
}

func TestAllowKeysOnADenyOnlyPromptVisiblyRespond(t *testing.T) {
	withColour(t)
	for _, k := range []string{"y", "Y", "a", "A"} {
		before := denyOnlyModel(true)
		after, _ := before.Update(keyRunes(k))
		if before.View() == after.View() {
			t.Fatalf("%q changed nothing on screen", k)
		}
		again, _ := after.Update(tea.KeyMsg{Type: tea.KeyTab})
		if again.notePressed {
			t.Fatalf("flash did not clear on the next key")
		}
	}
}

func TestTruncatedRequestIgnoresAllowKeys(t *testing.T) {
	for _, k := range []string{"y", "Y", "a", "A"} {
		m, cmd := denyOnlyModel(true).Update(keyRunes(k))
		if !m.Pending() || cmd != nil {
			t.Fatalf("%q answered a deny-only prompt: state=%v", k, m.State())
		}
	}
	// Tab walks only to deny; Enter then denies, never approves.
	m, _ := denyOnlyModel(true).Update(tea.KeyMsg{Type: tea.KeyTab})
	if m.chosen != ConfirmationDenied {
		t.Fatalf("tab chose %v, want Denied", m.chosen)
	}
	_, cmd := m.Update(tea.KeyMsg{Type: tea.KeyEnter})
	msg := cmd().(ConfirmationDecidedMsg)
	if msg.Approved || msg.Always {
		t.Fatalf("enter approved: %+v", msg)
	}
}

func TestTruncatedRequestDenyStillWorks(t *testing.T) {
	for _, k := range []tea.KeyMsg{keyRunes("n"), {Type: tea.KeyEsc}} {
		m, cmd := denyOnlyModel(true).Update(k)
		if m.State() != ConfirmationDenied || cmd == nil {
			t.Fatalf("deny key %v: state=%v", k, m.State())
		}
		if msg := cmd().(ConfirmationDecidedMsg); msg.Approved {
			t.Fatalf("deny approved: %+v", msg)
		}
	}
}

func TestUntruncatedRequestIsUnchanged(t *testing.T) {
	view := ansi.Strip(denyOnlyModel(false).View())
	if strings.Contains(view, "too long to show") || !strings.Contains(view, "always") {
		t.Fatalf("unflagged prompt changed:\n%s", view)
	}
	m, _ := denyOnlyModel(false).Update(keyRunes("a"))
	if m.chosen != ConfirmationAlways {
		t.Fatalf("a did not pick always")
	}
	m, cmd := denyOnlyModel(false).Update(keyRunes("y"))
	if m.State() != ConfirmationApproved || !cmd().(ConfirmationDecidedMsg).Approved {
		t.Fatalf("y no longer approves")
	}
}

// withColour turns styling on for the test: the default profile in `go test`
// has no colour, so bold and underline would never reach the string.
func withColour(t *testing.T) {
	t.Helper()
	prev := lipgloss.ColorProfile()
	lipgloss.SetColorProfile(termenv.TrueColor)
	t.Cleanup(func() { lipgloss.SetColorProfile(prev) })
}

func denyPolishModel(width, rows int, body string, truncated bool) ConfirmationModel {
	m := NewConfirmationModel("r1", "run_shell_command", body, "").
		WithLiveChannel("c1", "").WithArgsTruncated(truncated).WithFullSummary(body + "\nend")
	m.SetWidth(width)
	if rows > 0 {
		m.SetMaxRows(rows)
	}
	return m
}

func TestFlashedNoteKeepsWordsOnTheSameLines(t *testing.T) {
	withColour(t)
	for _, w := range []int{40, 80} {
		plain := denyPolishModel(w, 0, "rm big", true)
		flashed, _ := plain.Update(keyRunes("y"))
		if plain.View() == flashed.View() {
			t.Fatalf("width %d: flash changed nothing on screen", w)
		}
		if a, b := ansi.Strip(plain.View()), ansi.Strip(flashed.View()); a != b {
			t.Fatalf("width %d: flash moved text:\n%s\n--- vs ---\n%s", w, a, b)
		}
	}
}

func TestDenyOnlyHidesTheRiskNoteButNormalPromptsKeepIt(t *testing.T) {
	const risk = "A shell command can read"
	for _, rows := range []int{0, 14} {
		body := "rm big"
		if rows > 0 {
			body = strings.Repeat("rm line\n", 30)
		}
		if v := ansi.Strip(denyPolishModel(80, rows, body, true).View()); strings.Contains(v, risk) || strings.Contains(v, "reversible") {
			t.Fatalf("rows=%d: deny-only shows a risk note:\n%s", rows, v)
		}
		if v := ansi.Strip(denyPolishModel(80, rows, body, false).View()); !strings.Contains(v, risk) {
			t.Fatalf("rows=%d: normal destructive prompt lost its risk note:\n%s", rows, v)
		}
	}
}

func TestDenyOnlyHasNoReadToTheEndAndCountsLinesOnlyWhenScrolling(t *testing.T) {
	short := ansi.Strip(denyPolishModel(80, 0, "rm big", true).View())
	roomy := ansi.Strip(denyPolishModel(80, 40, "rm big", true).View())
	for _, v := range []string{short, roomy} {
		if strings.Contains(v, "read to the end") || strings.Contains(v, "lines ") {
			t.Fatalf("body fits, yet a reading status shows:\n%s", v)
		}
	}
	m := denyPolishModel(80, 12, strings.Repeat("rm line\n", 30), true)
	if v := ansi.Strip(m.View()); !strings.Contains(v, "lines 1-") {
		t.Fatalf("scrolling body lost its line count:\n%s", v)
	}
	for i := 0; i < 60; i++ {
		m, _ = m.Update(tea.KeyMsg{Type: tea.KeyDown})
	}
	v := ansi.Strip(m.View())
	if strings.Contains(v, "read to the end") || !strings.Contains(v, "lines ") {
		t.Fatalf("at the end of a scrolling deny-only body:\n%s", v)
	}
	normal := denyPolishModel(80, 12, strings.Repeat("rm line\n", 30), false)
	for i := 0; i < 60; i++ {
		normal, _ = normal.Update(tea.KeyMsg{Type: tea.KeyDown})
	}
	if v := ansi.Strip(normal.View()); !strings.Contains(v, "read to the end") {
		t.Fatalf("normal prompt lost its reading status:\n%s", v)
	}
}

func TestWriteDenyOnlyShots(t *testing.T) {
	dir := os.Getenv("DENY_SHOTS_DIR")
	if dir == "" {
		t.Skip("DENY_SHOTS_DIR not set")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, w := range []int{80, 40} {
		before := denyPolishModel(w, 0, "rm -rf ~/big-folder && echo done", true)
		after, _ := before.Update(keyRunes("y"))
		for name, m := range map[string]ConfirmationModel{"before": before, "after": after} {
			f := filepath.Join(dir, fmt.Sprintf("denyonly_%d_%s.txt", w, name))
			if err := os.WriteFile(f, []byte(ansi.Strip(m.View())+"\n"), 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
}
