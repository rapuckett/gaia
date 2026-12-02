// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * What the native engine's rejections and closes mean for the app: the same mapping `modules/gaia-transport/voice`
 * exports, which replaces this file once that module ships.
 */

import { isVoiceErrorCode, type VoiceFailure } from '@webui/voice/protocol';

import type { VoiceClosed } from './voiceNative';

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
