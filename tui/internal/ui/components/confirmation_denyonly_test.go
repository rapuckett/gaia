// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package components

import (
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
	if !strings.Contains(view, "too long to show in full") || !strings.Contains(view, "deny") {
		t.Fatalf("missing note or deny key:\n%s", view)
	}
	for _, bad := range []string{"always", "once"} {
		if strings.Contains(view, bad) {
			t.Fatalf("deny-only prompt offers %q:\n%s", bad, view)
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
