// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package client

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/amd/gaia/tui/internal/event"
)

// reply_style negotiation (contract 2.34): a voice turn asks the flagship for
// a spoken summary, and only a flagship that takes the field is sent it.

func TestAVoiceTurnSendsReplyStyleToTheFlagshipAt228(t *testing.T) {
	f := newFakeRelay(t)
	f.contractVersion = "2.34"
	f.strictBody = true
	f.stream = func(w http.ResponseWriter, flush func(), _ queryRequest) {
		frame(w, `{"type":"final","answer":"<spoken>Hi.</spoken>"}`)
		flush()
	}
	c := f.clientFor(t, "gaia")
	if err := c.CheckVoiceReplies(context.Background()); err != nil {
		t.Fatalf("a 2.34 flagship was refused: %v", err)
	}
	ch, err := c.Send(WithReplyStyle(context.Background(), ReplyStyleVoice), "hello")
	if err != nil {
		t.Fatal(err)
	}
	if !hasFinal(collect(t, ch)) {
		t.Fatal("the turn did not complete")
	}
	if got := f.queries[0].ReplyStyle; got != "voice" {
		t.Errorf("reply_style = %q: %s", got, f.lastRawBody())
	}
}

func TestATypedTurnNeverSendsReplyStyle(t *testing.T) {
	f := newFakeRelay(t)
	f.contractVersion = "2.34"
	sendOnce(t, f, "gaia")
	if raw := f.lastRawBody(); strings.Contains(raw, "reply_style") {
		t.Errorf("a typed turn carried reply_style: %s", raw)
	}
}

func TestAnOlderFlagshipRefusesVoiceMode(t *testing.T) {
	for _, tc := range []struct{ agent, version string }{
		{"gaia", "2.33"},
		{"email", "2.34"},
	} {
		f := newFakeRelay(t)
		f.contractVersion = tc.version
		c := f.clientFor(t, tc.agent)
		err := c.CheckVoiceReplies(context.Background())
		if err == nil || !strings.Contains(err.Error(), "Voice mode needs a newer GAIA agent") {
			t.Errorf("%s@%s: err = %v", tc.agent, tc.version, err)
		}
		if _, err := c.Send(WithReplyStyle(context.Background(), ReplyStyleVoice), "hi"); err == nil {
			t.Errorf("%s@%s: a voice turn was sent to a peer that rejects reply_style", tc.agent, tc.version)
		}
	}
}

// gaiacpp reports contract 2.27 but lists reply_style among its capabilities.
func TestAVoiceTurnReachesGaiacppByItsCapability(t *testing.T) {
	f := newFakeRelay(t)
	f.versionBody = `{"apiVersion":"2.27","version":"0.28.1","agent":"gaia","capabilities":{"reply_style":true}}`
	f.stream = func(w http.ResponseWriter, flush func(), _ queryRequest) {
		frame(w, `{"type":"final","answer":"<spoken>Hi.</spoken>"}`)
		flush()
	}
	c := f.clientFor(t, "gaia")
	if err := c.CheckVoiceReplies(context.Background()); err != nil {
		t.Fatalf("gaiacpp with capabilities.reply_style was refused: %v", err)
	}
	ch, err := c.Send(WithReplyStyle(context.Background(), ReplyStyleVoice), "hello")
	if err != nil {
		t.Fatal(err)
	}
	collect(t, ch)
	if got := f.queries[0].ReplyStyle; got != "voice" {
		t.Errorf("reply_style = %q: %s", got, f.lastRawBody())
	}
}

func TestAGaiacppWithoutTheCapabilityRefusesVoiceMode(t *testing.T) {
	f := newFakeRelay(t)
	f.versionBody = `{"apiVersion":"2.27","version":"0.28.0","agent":"gaia","capabilities":{"warm_up":true}}`
	c := f.clientFor(t, "gaia")
	if err := c.CheckVoiceReplies(context.Background()); err == nil {
		t.Fatal("a gaiacpp that doesn't list reply_style was offered voice mode")
	}
}

// The stdio half: gaiacpp, run by the terminal UI itself.

const voiceHelperEnv = "GAIA_TEST_VOICE_HELPER"

// TestNativeVoiceHelper stands in for gaiacpp --stdio: it pings once with the
// reply styles the mode names, then answers each line with the line it read.
func TestNativeVoiceHelper(t *testing.T) {
	mode := os.Getenv(voiceHelperEnv)
	if mode == "" {
		return
	}
	ping := map[string]any{"type": "status", "message": "", "model_id": "mock-model"}
	if mode == "voice" {
		ping["reply_styles"] = []string{"text", "voice"}
	}
	line, _ := json.Marshal(ping)
	fmt.Println(string(line))
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		answer, _ := json.Marshal(map[string]string{"type": "final", "answer": scanner.Text()})
		fmt.Println(string(answer))
	}
	os.Exit(0)
}

func nativeVoiceClient(t *testing.T, mode string) *SubprocessClient {
	t.Helper()
	t.Setenv(voiceHelperEnv, mode)
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	c := NewNativeSubprocessClient(self, []string{"-test.run=^TestNativeVoiceHelper$"}, false)
	t.Cleanup(func() { _ = c.Close() })
	return c
}

// sentLine sends query and returns the stdin line the helper echoed back.
func sentLine(t *testing.T, c *SubprocessClient, ctx context.Context, query string) map[string]string {
	t.Helper()
	ch, err := c.Send(ctx, query)
	if err != nil {
		t.Fatal(err)
	}
	var echoed map[string]string
	for evt := range ch {
		if final, ok := evt.(event.CanonicalFinalEvent); ok {
			if err := json.Unmarshal([]byte(final.Answer), &echoed); err != nil {
				t.Fatalf("the helper echoed %q: %v", final.Answer, err)
			}
		}
	}
	return echoed
}

func TestGaiacppOverStdioTakesAVoiceTurnAndTheNextTypedOneSendsNoStyle(t *testing.T) {
	c := nativeVoiceClient(t, "voice")
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := c.CheckVoiceReplies(ctx); err == nil || !strings.Contains(err.Error(), "hasn't finished starting") {
		t.Fatalf("before the ping, err = %v", err)
	}
	// The warm-up is the turn that reads the ping.
	if got := sentLine(t, c, ctx, WarmUpQuery); got[replyStyleField] != "" {
		t.Fatalf("the warm-up carried a reply style: %v", got)
	}
	if err := c.CheckVoiceReplies(ctx); err != nil {
		t.Fatalf("a gaiacpp that lists voice was refused: %v", err)
	}
	voice := sentLine(t, c, WithReplyStyle(ctx, ReplyStyleVoice), "what time is it")
	if voice[queryKey] != "what time is it" || voice[replyStyleField] != ReplyStyleVoice {
		t.Errorf("voice turn line = %v", voice)
	}
	typed := sentLine(t, c, ctx, "and the date?")
	if _, ok := typed[replyStyleField]; ok || typed[queryKey] != "and the date?" {
		t.Errorf("typed turn line = %v", typed)
	}
}

func TestAnOlderGaiacppOverStdioRefusesVoiceMode(t *testing.T) {
	c := nativeVoiceClient(t, "old")
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	sentLine(t, c, ctx, WarmUpQuery)
	err := c.CheckVoiceReplies(ctx)
	if err == nil || !strings.Contains(err.Error(), "needs a newer") {
		t.Fatalf("err = %v", err)
	}
	if _, err := c.Send(WithReplyStyle(ctx, ReplyStyleVoice), "hi"); err == nil {
		t.Error("a voice turn was sent to a gaiacpp that never listed voice")
	}
}

func TestThePythonAgentOverStdioRefusesVoiceMode(t *testing.T) {
	c := NewCanonicalSubprocessClient("gaia-agent", nil, false)
	err := c.CheckVoiceReplies(context.Background())
	if err == nil || !strings.Contains(err.Error(), "background service") {
		t.Fatalf("err = %v", err)
	}
}
