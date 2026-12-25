// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package chat

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/charmbracelet/x/ansi"

	"github.com/amd/gaia/tui/internal/event"
)

// researchTurn is a web-research answer: one search, two pages from one site,
// one from another, and a document search.
func researchTurn(t *testing.T, m *ChatModel, now *time.Time) {
	startTurn(m, *now, "What does it cost to camp in Yosemite this summer?")
	at(t, m, now, time.Second, call("search_web", `{"query":"Yosemite camping fees 2026"}`))
	at(t, m, now, 2*time.Second, result("search_web", `{"success":true}`))
	for _, u := range []string{
		"https://www.nps.gov/yose/planyourvisit/fees.htm",
		"https://www.nps.gov/yose/planyourvisit/camping.htm",
		"https://www.recreation.gov/camping/campgrounds/232447",
	} {
		at(t, m, now, time.Second, call("fetch_page", `{"url":`+jsonString(u)+`}`))
		at(t, m, now, 2*time.Second, result("fetch_page", `{"success":true}`))
	}
	at(t, m, now, time.Second, call("query_documents", `{"query":"campground reservation rules"}`))
	at(t, m, now, time.Second, result("query_documents", `{"success":true,"source_files":["C:/Users/me/Documents/park_guide.pdf"]}`))
	at(t, m, now, time.Second, event.CanonicalFinalEvent{Type: "final", Answer: "Campsites are $36 a night; reserve on recreation.gov."})
}

func lastAnswer(m ChatModel) Message {
	for i := len(m.messages) - 1; i >= 0; i-- {
		if m.messages[i].Role == RoleAssistant {
			return m.messages[i]
		}
	}
	return Message{}
}

func TestWebResearchListsThePagesItUsed(t *testing.T) {
	m, now := frameChat(t, 100, 40)
	at(t, m, now, 0, event.CanonicalStatusEvent{
		Type: "status", ModelID: "Gemma-4-E4B-it-GGUF", ModelDisplay: "Gemma-4-E4B-it-GGUF",
		ModelBackend: "lemonade", ModelPlace: "local",
	})
	researchTurn(t, m, now)
	p := lastAnswer(*m).Provenance
	if p == nil {
		t.Fatal("a research answer has no provenance")
	}
	want := []string{
		"https://www.nps.gov/yose/planyourvisit/fees.htm",
		"https://www.nps.gov/yose/planyourvisit/camping.htm",
		"https://www.recreation.gov/camping/campgrounds/232447",
		"C:/Users/me/Documents/park_guide.pdf",
	}
	if strings.Join(p.sources, "|") != strings.Join(want, "|") {
		t.Errorf("sources = %v", p.sources)
	}
	got := screen(*m)
	if !strings.Contains(got, "ran on this PC · read 3 pages from nps.gov and 1 more site · 1 document") {
		t.Errorf("the provenance line is wrong:\n%s", got)
	}
	// Each source is a terminal hyperlink to the page itself.
	if styled := m.View(); !strings.Contains(styled, osc8Prefix+"https://www.nps.gov/yose/planyourvisit/fees.htm"+osc8Sep) {
		t.Errorf("sources are not links")
	}
}

// Pages that differ only past what a short address shows print it in full, so
// the list never repeats a line.
func TestSourcesThatLookAlikeShowWhatDiffers(t *testing.T) {
	m, now := frameChat(t, 100, 40)
	startTurn(m, *now, "What's the weather in Seattle?")
	for _, u := range []string{
		"https://wttr.in/Seattle?format=3",
		"https://wttr.in/Seattle?format=%C%20%t",
		"https://weather.com/today?unit=f",
	} {
		at(t, m, now, time.Second, call("fetch_page", `{"url":`+jsonString(u)+`}`))
		at(t, m, now, 2*time.Second, result("fetch_page", `{"success":true}`))
	}
	at(t, m, now, time.Second, event.CanonicalFinalEvent{Type: "final", Answer: "Sunny, 45°F."})
	got := screen(*m)
	for _, want := range []string{"wttr.in/Seattle?format=3", "wttr.in/Seattle?format=%C%20%t", "weather.com/today"} {
		if !strings.Contains(got, want) {
			t.Errorf("no source %q:\n%s", want, got)
		}
	}
	if strings.Contains(got, "unit=f") {
		t.Errorf("an address nothing else looks like is not shortened:\n%s", got)
	}
}

// On a narrow terminal the end of a look-alike address survives the cut, and
// documents with one file name show their folders.
func TestLookAlikeSourcesStayApartWhenCut(t *testing.T) {
	m, _ := frameChat(t, 100, 40)
	long := "https://youtube.com/watch?list=" + strings.Repeat("x", 80) + "&v="
	rows := strings.Join(m.renderProvenance(&provenance{sources: []string{
		long + "abc", long + "abd",
		filepath.Join("docs", "january", "report.pdf"), filepath.Join("docs", "february", "report.pdf"),
	}}), "\n")
	for _, want := range []string{"v=abc", "v=abd", "january", "february"} {
		if !strings.Contains(ansi.Strip(rows), want) {
			t.Errorf("no %q in:\n%s", want, rows)
		}
	}
}

// "This PC" only when the agent proved it; an unproven place is left out.
func TestATurnSaysWhereItRanOnlyWhenKnown(t *testing.T) {
	for _, tc := range []struct{ name, backend, model, place, want string }{
		{"fireworks", "fireworks", "fireworks.kimi-k2", "cloud", "ran on Fireworks AI · read 1 page"},
		{"amd", "amd", "amd.gpt-oss-120b", "cloud", "ran on AMD LLM Gateway · read 1 page"},
		{"local", "lemonade", "Gemma-4-E4B-it-GGUF", "local", "ran on this PC · read 1 page"},
		{"unknown", "lemonade", "someones-model", "unknown", "read 1 page"},
		{"older agent", "lemonade", "someones-model", "", "read 1 page"},
	} {
		m, now := frameChat(t, 100, 30)
		at(t, m, now, 0, event.CanonicalStatusEvent{
			Type: "status", ModelID: tc.model, ModelDisplay: tc.model,
			ModelBackend: tc.backend, ModelRemote: tc.place == "cloud", ModelPlace: tc.place,
		})
		startTurn(m, *now, "what does this page say?")
		at(t, m, now, time.Second, call("fetch_page", `{"url":"https://example.com/a"}`))
		at(t, m, now, time.Second, result("fetch_page", `{"success":true}`))
		at(t, m, now, time.Second, event.CanonicalFinalEvent{Type: "final", Answer: "It says hello."})
		got := screen(*m)
		if !strings.Contains(got, tc.want) {
			t.Errorf("%s: want %q in\n%s", tc.name, tc.want, got)
		}
		if tc.place != "local" && tc.place != "cloud" && strings.Contains(got, "ran on") {
			t.Errorf("%s: claimed a place it can't prove:\n%s", tc.name, got)
		}
	}
}

// A turn with nothing to say but where it ran adds no line when that is unknown.
func TestAnUnknownPlaceWithNothingElseAddsNoLine(t *testing.T) {
	m, _ := frameChat(t, 100, 30)
	if rows := m.renderProvenance(&provenance{}); len(rows) != 0 {
		t.Errorf("rows = %q, want none", rows)
	}
}

func TestNothingIsAddedToAnAnswerWithoutTools(t *testing.T) {
	m, now := frameChat(t, 100, 20)
	startTurn(m, *now, "hello")
	at(t, m, now, time.Second, event.CanonicalFinalEvent{Type: "final", Answer: "Hi there."})
	if got := screen(*m); strings.Contains(got, "ran on") || strings.Contains(got, "Sources") {
		t.Errorf("a plain answer gained provenance:\n%s", got)
	}
}

func TestEveryLiveToolFailedSaysSo(t *testing.T) {
	m, now := frameChat(t, 100, 30)
	startTurn(m, *now, "what is the weather in Austin")
	at(t, m, now, time.Second, call("search_web", `{"query":"Austin weather"}`))
	at(t, m, now, time.Second, event.CanonicalToolResultEvent{Type: "tool_result", Tool: "search_web",
		Data: json.RawMessage(`{"success":false,"error":"network unreachable"}`)})
	at(t, m, now, time.Second, call("fetch_page", `{"url":"https://weather.gov/austin"}`))
	at(t, m, now, time.Second, event.CanonicalToolResultEvent{Type: "tool_result", Tool: "fetch_page",
		Data: json.RawMessage(`{"success":false,"error":"network unreachable"}`)})
	at(t, m, now, time.Second, event.CanonicalFinalEvent{Type: "final", Answer: "Usually hot."})
	got := screen(*m)
	if !strings.Contains(got, "[!] Couldn't get live data") {
		t.Errorf("an all-failed live lookup did not say so:\n%s", got)
	}
	if strings.Contains(got, "Sources") {
		t.Errorf("a failed fetch is listed as a source:\n%s", got)
	}

	// One success is live data: no warning.
	m2, now2 := frameChat(t, 100, 30)
	startTurn(m2, *now2, "what is the weather in Austin")
	at(t, m2, now2, time.Second, call("search_web", `{"query":"Austin weather"}`))
	at(t, m2, now2, time.Second, event.CanonicalToolResultEvent{Type: "tool_result", Tool: "search_web",
		Data: json.RawMessage(`{"success":false,"error":"network unreachable"}`)})
	at(t, m2, now2, time.Second, call("fetch_page", `{"url":"https://weather.gov/austin"}`))
	at(t, m2, now2, time.Second, result("fetch_page", `{"success":true}`))
	at(t, m2, now2, time.Second, event.CanonicalFinalEvent{Type: "final", Answer: "92°F."})
	if got := screen(*m2); strings.Contains(got, "Couldn't get live data") {
		t.Errorf("a turn that got a page still warns:\n%s", got)
	}
}

func TestFrameSources(t *testing.T) {
	for _, tc := range []struct {
		name string
		w, h int
	}{{"sources", 100, 30}, {"sources-40", 40, 34}} {
		t.Run(tc.name, func(t *testing.T) {
			m, now := frameChat(t, tc.w, tc.h)
			researchTurn(t, m, now)
			got := screen(*m)
			golden(t, tc.name, got)
			if nc := noColorView(t, *m, "ran on", "Sources", "nps.gov/"); nc != got {
				t.Errorf("the NO_COLOR frame differs:\n%s", nc)
			}
			for i, row := range strings.Split(got, "\n") {
				if w := ansi.StringWidth(row); w > tc.w {
					t.Errorf("row %d is %d columns wide: %q", i, w, row)
				}
			}
		})
	}
}
