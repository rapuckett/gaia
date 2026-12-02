// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * What voice mode needs from the native voice engine: the socket, the microphone and the speaker live there, and
 * only JSON crosses to JavaScript. `modules/gaia-transport/voice.ts` provides the real one; `fakeVoiceNative.ts`
 * plays it in tests and the gallery. The mic permission is not here: it goes through useMicAccess.
 */

import type { VoicePurpose } from '@webui/voice/protocol';

export interface VoiceOpen {
    /** One per session; every event carries it. */
    id: string;
    /** The vault entry: the token, pin and origins are read natively. */
    pcId: string;
    /** `wss://<paired origin>/api/voice/session`; must be on one of the PC's saved origins. */
    url: string;
    purpose: VoicePurpose;
    /** The voice language; also sent in `start`. */
    language: string;
    /** 0..1, from the voice status's volume / 100. */
    volume: number;
    /** Push to talk, or muted by the user, at open: no capture until setMuted(false). */
    muted: boolean;
}

/** One server JSON message as received, with the speech samples (24 kHz) pushed and played at that moment. */
export interface VoiceServerMessage {
    id: string;
    json: string;
    pushed: number;
    played: number;
}

/** `idle` comes when the speech drained, or with `flushed` when it was dropped. */
export interface VoicePlayback {
    id: string;
    state: 'playing' | 'idle';
    played: number;
    pushed: number;
    flushed?: boolean;
}

/** Local levels, 0..1. */
export interface VoiceLevel {
    id: string;
    mic: number;
    speech: number;
}

export type VoicePauseReason = 'background' | 'interruption' | 'route';

/** Native already stopped the audio and closed the socket. `error` is set when the pause needs a card (mic_missing, mic_busy). */
export interface VoicePaused {
    id: string;
    reason: VoicePauseReason;
    error?: string;
    message?: string;
}

/** The socket ended after it opened; `error` is set for every end nobody asked for. */
export interface VoiceClosed {
    id: string;
    code: number;
    reason: string;
    status?: number;
    error?: string;
    message?: string;
}

export type VoiceEvents = {
    onVoiceEvent: VoiceServerMessage;
    onPlayback: VoicePlayback;
    onLevel: VoiceLevel;
    onPaused: VoicePaused;
    onClosed: VoiceClosed;
};

export type VoiceEventName = keyof VoiceEvents;

export interface VoiceSubscription {
    remove(): void;
}

/**
 * After `open` resolves, exactly one of onPaused or onClosed ends the session unless JavaScript closes it first.
 * Rejections carry a native `code` (see `openOutcome`).
 */
export interface GaiaVoiceNative {
    /** Starts the audio session, opens the socket and sends `start`. Mic frames flow after `ready`. */
    open(options: VoiceOpen): Promise<void>;
    /** One JSON client message (speak, speak_end, commit, expect); start, stop and playback are native's own. */
    send(id: string, json: string): void;
    /** Flushes GAIA's speech here, then sends `interrupt`. */
    interrupt(id: string): void;
    /** Muted stops capture, so the system's mic indicator goes off; playback goes on. */
    setMuted(id: string, muted: boolean): void;
    setVolume(id: string, volume: number): void;
    /** Sends `stop`, closes the socket and gives the audio back. No event follows. Idempotent. */
    close(id: string): Promise<void>;
    addListener<E extends VoiceEventName>(event: E, listener: (event: VoiceEvents[E]) => void): VoiceSubscription;
}
