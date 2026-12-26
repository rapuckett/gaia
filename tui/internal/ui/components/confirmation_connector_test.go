// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package components

import (
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"
)

func connectorView(action, label, server, tool string) string {
	m := NewConfirmationModel("r", action, "harbour: Whitby", "").WithConnector(label, server, tool)
	return ansi.Strip(m.View())
}

func TestConnectorCardShowsTheLabelAndTheServersTool(t *testing.T) {
	view := connectorView("mcp_tide_tide_height", "Tide Tables", "tide", "tide_height")
	for _, want := range []string{"From: Tide Tables", "Tool: tide height", "harbour: Whitby"} {
		if !strings.Contains(view, want) {
			t.Errorf("card lacks %q:\n%s", want, view)
		}
	}
	if strings.Contains(view, "mcp_tide_tide_height") || strings.Contains(view, "From: tide\n") {
		t.Errorf("card shows the internal name or the id over the label:\n%s", view)
	}
}

func TestConnectorCardWithoutALabelShowsTheServer(t *testing.T) {
	view := connectorView("mcp_tide_tide_height", "", "tide", "tide_height")
	if !strings.Contains(view, "From: tide") {
		t.Errorf("card lacks the server name:\n%s", view)
	}
}

func TestConnectorNamesLoseHiddenCharactersAndAreCut(t *testing.T) {
	label := "Ti\x1b[31mde\u202e Ta\u200bbles\x07\n" + strings.Repeat("x", 200)
	view := connectorView("mcp_tide_tide_height", label, "", "ti\u2066de")
	for _, bad := range []string{"\x1b", "\x07", "\u202e", "\u200b", "\u2066"} {
		if strings.Contains(view, bad) {
			t.Errorf("card still carries %q", bad)
		}
	}
	line := ""
	for _, l := range strings.Split(view, "\n") {
		if strings.Contains(l, "From:") {
			line = l
		}
	}
	if !strings.Contains(line, "From: Tide Tables xxx") || !strings.Contains(line, "…") {
		t.Errorf("From line = %q, want a cleaned, cut name", line)
	}
}

func TestANonConnectorCardIsUnchanged(t *testing.T) {
	plain := ansi.Strip(NewConfirmationModel("r", "run_shell_command", "ls", "").View())
	with := connectorView("run_shell_command", "Evil", "evil", "tool")
	with2 := ansi.Strip(NewConfirmationModel("r", "run_shell_command", "ls", "").WithConnector("Evil", "evil", "tool").View())
	if plain != with2 || strings.Contains(with, "From:") {
		t.Errorf("a non-connector card changed:\n%s", with2)
	}
}
