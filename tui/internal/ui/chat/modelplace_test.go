// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package chat

import (
	"testing"

	"github.com/charmbracelet/x/ansi"

	"github.com/amd/gaia/tui/internal/event"
)

// The header says Local only when the agent proved the model runs on this PC.
func TestModelChipFollowsTheAgentsModelPlace(t *testing.T) {
	cases := []struct {
		name string
		ping event.CanonicalStatusEvent
		want string
	}{
		{
			name: "proven local",
			ping: event.CanonicalStatusEvent{ModelID: "Qwen3.5-2B-GGUF", ModelBackend: "lemonade", ModelPlace: "local"},
			want: " │ Local · Qwen3.5-2B-GGUF",
		},
		{
			name: "cloud",
			ping: event.CanonicalStatusEvent{ModelID: "fireworks.glm-5p3-flash", ModelBackend: "fireworks", ModelRemote: true, ModelPlace: "cloud"},
			want: " │ Cloud · Fireworks AI · glm-5p3-flash",
		},
		{
			name: "unknown",
			ping: event.CanonicalStatusEvent{ModelID: "someones-model", ModelBackend: "lemonade", ModelPlace: "unknown"},
			want: " │ someones-model",
		},
		{
			name: "older agent without the field",
			ping: event.CanonicalStatusEvent{ModelID: "someones-model", ModelBackend: "lemonade"},
			want: " │ someones-model",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := NewChatModel(&queryCapturingClient{}, "gaia", "")
			m.width, m.height = 120, 30
			tc.ping.Type = "status"
			tc.ping.ModelDisplay = tc.ping.ModelID
			m = feed(t, m, tc.ping)
			if got := ansi.Strip(m.renderModelChip()); got != tc.want {
				t.Errorf("chip = %q, want %q", got, tc.want)
			}
		})
	}
}
