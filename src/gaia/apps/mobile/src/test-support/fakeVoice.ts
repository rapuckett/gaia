// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ServerEvent } from '@webui/voice/protocol';

import type { NativeSubscription } from '../../modules/gaia-transport';
import type {
    GaiaVoiceNative,
    MicPermission,
    VoiceClosed,
    VoiceEventName,
    VoiceEvents,
    VoiceLevel,
    VoiceOpen,
    VoicePauseReason,
    VoicePaused,
    VoicePlayback,
    VoiceServerMessage,
} from '../../modules/gaia-transport/voice';

type Listener = (event: never) => void;

/** A rejection as the native module makes one: an Error with the native `code`. */
export function voiceRejection(code: string, message = `voice open failed: ${code}`): Error & { code: string } {
    return Object.assign(new Error(message), { code });
}

/**
 * GaiaVoiceNative in memory: records what JavaScript asked for and lets a test play the PC and the platform.
 * Like the real module, an open session stops taking calls once it pauses or closes.
 */
export class FakeVoice implements GaiaVoiceNative {
    opened: VoiceOpen[] = [];
    sent: { id: string; message: Record<string, unknown> }[] = [];
    interrupts: string[] = [];
    muted: { id: string; muted: boolean }[] = [];
    volumes: { id: string; volume: number }[] = [];
    closed: string[] = [];
    permission: MicPermission = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
    permissionAfterRequest: MicPermission | null = null;
    /** Set to make the next open reject, as the native module would. */
    openError: (Error & { code: string }) | null = null;
    private live = new Set<string>();
    private listeners = new Map<VoiceEventName, Set<Listener>>();
    private pushed = 0;
    private played = 0;

    async open(options: VoiceOpen): Promise<void> {
        this.opened.push(options);
        const error = this.openError;
        this.openError = null;
        if (error) throw error;
        this.live.add(options.id);
    }

    send(id: string, json: string): void {
        const message = JSON.parse(json) as Record<string, unknown>;
        if (['start', 'stop', 'playback'].includes(String(message.type))) {
            throw voiceRejection('bad_request', `The voice module sends ${String(message.type)} itself; JavaScript may not.`);
        }
        if (this.live.has(id)) this.sent.push({ id, message });
    }

    interrupt(id: string): void {
        if (!this.live.has(id)) return;
        this.interrupts.push(id);
        this.flush(id);
    }

    setMuted(id: string, muted: boolean): void {
        if (this.live.has(id)) this.muted.push({ id, muted });
    }

    setVolume(id: string, volume: number): void {
        if (this.live.has(id)) this.volumes.push({ id, volume });
    }

    async close(id: string): Promise<void> {
        if (!this.live.delete(id)) return;
        this.closed.push(id);
    }

    async getMicPermission(): Promise<MicPermission> {
        return this.permission;
    }

    async requestMicPermission(): Promise<MicPermission> {
        if (this.permissionAfterRequest) this.permission = this.permissionAfterRequest;
        return this.permission;
    }

    addListener<E extends VoiceEventName>(event: E, listener: (event: VoiceEvents[E]) => void): NativeSubscription {
        const set = this.listeners.get(event) ?? new Set<Listener>();
        set.add(listener as Listener);
        this.listeners.set(event, set);
        return { remove: () => set.delete(listener as Listener) };
    }

    isOpen(id: string): boolean {
        return this.live.has(id);
    }

    /** The PC sends a JSON message. */
    server(id: string, event: ServerEvent): void {
        const message: VoiceServerMessage = { id, json: JSON.stringify(event), pushed: this.pushed, played: this.played };
        this.emit('onVoiceEvent', message);
    }

    /** The PC sends `samples` of speech at 24 kHz, and the player starts on it. */
    speech(id: string, samples: number): void {
        const starting = this.pushed === this.played;
        this.pushed += samples;
        if (starting) this.playback({ id, state: 'playing', played: this.played, pushed: this.pushed });
    }

    /** The player plays `samples`; at the end it goes idle. */
    play(id: string, samples: number): void {
        this.played = Math.min(this.pushed, this.played + samples);
        const state = this.played === this.pushed ? 'idle' : 'playing';
        this.playback({ id, state, played: this.played, pushed: this.pushed, ...(state === 'idle' ? { flushed: false } : {}) });
    }

    level(event: VoiceLevel): void {
        this.emit('onLevel', event);
    }

    /** The platform paused the session (lock, a call, headphones out): it is over. */
    pause(id: string, reason: VoicePauseReason, error?: string): void {
        this.live.delete(id);
        const event: VoicePaused = { id, reason, ...(error ? { error } : {}) };
        this.emit('onPaused', event);
    }

    /** The socket ended: it is over. */
    end(event: VoiceClosed): void {
        this.live.delete(event.id);
        this.emit('onClosed', event);
    }

    private flush(id: string): void {
        if (this.pushed === this.played) return;
        this.pushed = this.played;
        this.playback({ id, state: 'idle', played: this.played, pushed: this.pushed, flushed: true });
    }

    private playback(event: VoicePlayback): void {
        this.emit('onPlayback', event);
    }

    private emit<E extends VoiceEventName>(event: E, body: unknown): void {
        for (const listener of this.listeners.get(event) ?? []) (listener as (event: unknown) => void)(body);
    }
}
