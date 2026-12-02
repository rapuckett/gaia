// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { isVoiceErrorCode, type VoiceFailure, type VoicePurpose } from '@webui/voice/protocol';

import type { NativeSubscription } from './index';

export type { VoicePurpose };

export interface VoiceOpen {
    /** One per session; every event carries it. */
    id: string;
    /** The vault entry: the token, pin and origins are read natively. */
    pcId: string;
    /** `wss://<paired origin>/api/voice/session`; must be on one of the PC's saved origins. */
    url: string;
    purpose: VoicePurpose;
    /** The app's 2-letter locale; also sent in `start`. */
    language: string;
    /** 0..1, from the voice status's volume / 100. */
    volume: number;
    /** Push to talk, or muted by the user, at open: no capture until setMuted(false). */
    muted: boolean;
}

/** One server JSON message as received; `pushed` is the speech pushed so far, for caption timing. */
export interface VoiceServerMessage {
    id: string;
    json: string;
    pushed: number;
    played: number;
}

/** Speech samples at 24 kHz. `idle` comes when it drained, or with `flushed` when it was dropped. About 10 a second while playing. */
export interface VoicePlayback {
    id: string;
    state: 'playing' | 'idle';
    played: number;
    pushed: number;
    flushed?: boolean;
}

/** Local levels, 0..1, at most 20 a second, only when they change. */
export interface VoiceLevel {
    id: string;
    mic: number;
    speech: number;
}

export type VoicePauseReason = 'background' | 'interruption' | 'route';

/** Native already stopped the audio and closed the socket; nothing resumes until a new open. `error` is set when the pause needs a card (mic_missing, mic_busy). */
export interface VoicePaused {
    id: string;
    reason: VoicePauseReason;
    error?: string;
    message?: string;
}

/** The socket ended after it opened. `status` is the handshake's HTTP status when there was one; `error` is set for every end nobody asked for. */
export interface VoiceClosed {
    id: string;
    code: number;
    reason: string;
    status?: number;
    error?: string;
    message?: string;
}

/** The shape of expo's permission responses. */
export interface MicPermission {
    status: 'granted' | 'denied' | 'undetermined';
    granted: boolean;
    canAskAgain: boolean;
    expires: 'never' | number;
}

export type VoiceEvents = {
    onVoiceEvent: VoiceServerMessage;
    onPlayback: VoicePlayback;
    onLevel: VoiceLevel;
    onPaused: VoicePaused;
    onClosed: VoiceClosed;
};

export type VoiceEventName = keyof VoiceEvents;

/**
 * The native voice engine. After `open` resolves, exactly one of onPaused or onClosed ends the session, unless
 * JavaScript closes it first. An open that rejects ends it too (with onPaused as well, for code `paused`).
 * Rejections carry `code`: mic_denied, mic_missing, mic_busy, pin_mismatch, not_paired, origin_mismatch, keychain,
 * network, refused, session_lost, paused, aborted, bad_request.
 */
export interface GaiaVoiceNative {
    /** Starts the audio session and engine, opens the socket and sends `start`. Mic frames flow after `ready`. */
    open(options: VoiceOpen): Promise<void>;
    /** One JSON client message (speak, speak_end, commit, expect); throws bad_request for start, stop or playback, which native owns. */
    send(id: string, json: string): void;
    /** Flushes GAIA's speech here, then sends `interrupt`. */
    interrupt(id: string): void;
    /** Muted stops capture, so the system's mic indicator goes off; playback goes on. */
    setMuted(id: string, muted: boolean): void;
    setVolume(id: string, volume: number): void;
    /** Sends `stop`, closes the socket and gives the audio back. No event follows. Idempotent. */
    close(id: string): Promise<void>;
    getMicPermission(): Promise<MicPermission>;
    requestMicPermission(): Promise<MicPermission>;
    addListener<E extends VoiceEventName>(event: E, listener: (event: VoiceEvents[E]) => void): NativeSubscription;
}

const UNSUPPORTED =
    Platform.OS === 'web' ? 'Voice needs the GAIA app on a phone or tablet.' : "This build of the GAIA app has no voice. Install the latest version.";

function unsupported(): never {
    throw new Error(UNSUPPORTED);
}

const STUB: GaiaVoiceNative = {
    open: async () => unsupported(),
    send: () => unsupported(),
    interrupt: () => unsupported(),
    setMuted: () => unsupported(),
    setVolume: () => unsupported(),
    close: async () => unsupported(),
    getMicPermission: async () => unsupported(),
    requestMicPermission: async () => unsupported(),
    addListener: () => unsupported(),
};

const native = Platform.OS === 'ios' || Platform.OS === 'android' ? requireOptionalNativeModule<GaiaVoiceNative>('GaiaVoice') : null;

/** Whether this build has the native voice engine. */
export const voiceAvailable = native !== null;

export const GaiaVoice: GaiaVoiceNative = native ?? STUB;

/** What a rejected `open` means for the app. */
export type VoiceOpenOutcome =
    /** Show the voice error card. `networkFailure`: also tell the connection layer, so another route can be tried. */
    | { kind: 'failure'; failure: VoiceFailure; networkFailure: boolean }
    /** The PC's certificate changed: the existing GaiaPinMismatchError flow. */
    | { kind: 'pin_mismatch' }
    /** The pairing on this phone is unusable: the existing re-pair flows. */
    | { kind: 'repair'; code: 'not_paired' | 'origin_mismatch' | 'keychain' }
    /** The PC refused the handshake (401 or 403), which can't say why: re-check GET /api/voice/status (see failureAfterRefusal). */
    | { kind: 'check_status' }
    /** The app left the screen or was interrupted while connecting; onPaused carries the reason. */
    | { kind: 'paused' }
    /** JavaScript closed it before it connected. */
    | { kind: 'aborted' };

/** What an onClosed means for the app. */
export type VoiceClosedOutcome =
    /** The PC revoked this phone mid-session (close 1008): the device-gone flow. */
    | { kind: 'revoked' }
    | { kind: 'failure'; failure: VoiceFailure; networkFailure: boolean };

function codeOf(err: unknown): string {
    const code = (err as { code?: unknown } | null)?.code;
    return typeof code === 'string' ? code : '';
}

function messageOf(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

function failureFor(code: string, detail: string): { failure: VoiceFailure; networkFailure: boolean } {
    if (code === 'network') return { failure: { code: 'session_lost', detail }, networkFailure: true };
    return { failure: { code: isVoiceErrorCode(code) ? code : 'bad_request', detail }, networkFailure: false };
}

export function openOutcome(err: unknown): VoiceOpenOutcome {
    const code = codeOf(err);
    switch (code) {
        case 'pin_mismatch':
            return { kind: 'pin_mismatch' };
        case 'not_paired':
        case 'origin_mismatch':
        case 'keychain':
            return { kind: 'repair', code };
        case 'refused':
            return { kind: 'check_status' };
        case 'paused':
            return { kind: 'paused' };
        case 'aborted':
            return { kind: 'aborted' };
        default:
            return { kind: 'failure', ...failureFor(code, messageOf(err)) };
    }
}

export function closedOutcome(closed: VoiceClosed): VoiceClosedOutcome {
    if (closed.code === 1008) return { kind: 'revoked' };
    if (closed.error) return { kind: 'failure', ...failureFor(closed.error, closed.message ?? closed.error) };
    // A clean close the app didn't ask for: the PC ended the session without an error first.
    return { kind: 'failure', failure: { code: 'session_lost', detail: closed.reason || `closed with code ${closed.code}` }, networkFailure: false };
}

/**
 * After a `check_status` outcome: re-reads GET /api/voice/status through the pinned fetch, whose own path reports a
 * device the PC no longer knows (device-gone) or one still waiting for approval, and rejects with that. When the
 * status answers, the refusal had another cause, and the session is lost.
 */
export async function failureAfterRefusal(probeStatus: () => Promise<unknown>): Promise<VoiceFailure> {
    await probeStatus();
    return { code: 'session_lost', detail: 'the PC refused the voice connection' };
}
