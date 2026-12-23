// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package chat

import (
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"

	"github.com/amd/gaia/tui/internal/event"
)

func TestAFlaggedConfirmationEventRendersDenyOnly(t *testing.T) {
	for _, truncated := range []bool{true, false} {
		m, _ := newTestModel(t)
		m.streaming = true
		m = feed(t, m, event.CanonicalNeedsConfirmationEvent{
			Type: "needs_confirmation", RunID: "r1", Action: "run_shell",
			Summary: "rm x", ConfirmID: "c1", AlwaysScope: "rm", AlwaysLabel: "rm",
			ArgsTruncated: truncated,
		})
		if m.confirmation == nil {
			t.Fatal("no confirmation card")
		}
		view := ansi.Strip(m.confirmation.View())
		if got := strings.Contains(view, "Part of this request is too long to show"); got != truncated {
			t.Fatalf("truncated=%v note shown=%v:\n%s", truncated, got, view)
		}
		if got := strings.Contains(view, "once"); got == truncated {
			t.Fatalf("truncated=%v allow key shown=%v:\n%s", truncated, got, view)
		}
		if truncated && m.confirmation.OffersAlways() {
			t.Fatal("deny-only prompt offers always")
		}
	}
}
