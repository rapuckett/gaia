// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ServerEvent, VoiceFailure } from '@webui/voice/protocol';
import { isVoiceErrorCode } from '@webui/voice/protocol';

import type { NativeSubscription } from '../../../modules/gaia-transport';
import { closedOutcome, failureAfterRefusal, openOutcome, type GaiaVoiceNative } from '../../../modules/gaia-transport/voice';

/** `opening` is the connect: the mic button is busy. */
export type DictationPhase = 'idle' | 'opening' | 'listening' | 'finishing';

/** Why dictation can't start or continue, other than a voice failure. */
export type DictationBlock = 'needs_paired_pc';

export interface DictationState {
    phase: DictationPhase;
    /** Segments already recognized. */
    committed: string;
    /** The segment being recognized now. */
    partial: string;
    /** When listening began, for the timer. */
    startedAt: number | null;
    /** The five-minute cap stopped the recording. */
    limited: boolean;
    error: VoiceFailure | null;
    block: DictationBlock | null;
}

export const DICTATION_IDLE: DictationState = { phase: 'idle', committed: '', partial: '', startedAt: null, limited: false, error: null, block: null };

/** How long to wait for the last words after Stop before using what was shown. */
export const FINAL_WAIT_MS = 4000;

export interface DictationDeps {
    voice: GaiaVoiceNative;
    /** The paired, pinned PC to speak to, or null when this connection isn't one. */
    target: { pcId: string; url: string } | null;
    language: string;
    /** The words heard, to put in the box: called once per run, with the final text (and the partial, when it was cut short). */
    onText(text: string): void;
    /** Re-reads GET /api/voice/status through the pinned fetch after a refused handshake. */
    probeStatus(): Promise<unknown>;
    /** The connection layer hears of a network-level failure so it can pick another address. */
    onNetworkFailure(): void;
    now?(): number;
}

const joined = (parts: string[]) => parts.join(' ').replace(/\s+/g, ' ').trim();

let lastId = 0;

/** One dictation at a time: drives the native voice engine with purpose `dictation` and keeps the words heard. */
export class Dictation {
    private state = DICTATION_IDLE;
    private level = 0;
    private id: string | null = null;
    private finals: string[] = [];
    private serverError: VoiceFailure | null = null;
    private waiting: ReturnType<typeof setTimeout> | null = null;
    private subs: NativeSubscription[] = [];
    private listeners = new Set<() => void>();
    private levelListeners = new Set<() => void>();
    private deps: DictationDeps;

    constructor(deps: DictationDeps) {
        this.deps = deps;
    }

    setDeps(deps: DictationDeps): void {
        this.deps = deps;
    }

    getState = (): DictationState => this.state;
    getLevel = (): number => this.level;
    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };
    subscribeLevel = (listener: () => void): (() => void) => {
        this.levelListeners.add(listener);
        return () => this.levelListeners.delete(listener);
    };

    private set(patch: Partial<DictationState>): void {
        this.state = { ...this.state, ...patch };
        for (const l of this.listeners) l();
    }

    private setLevel(value: number): void {
        if (value === this.level) return;
        this.level = value;
        for (const l of this.levelListeners) l();
    }

    dismissNotice(): void {
        this.set({ error: null, block: null, limited: false });
    }

    async start(): Promise<void> {
        if (this.id || this.state.phase !== 'idle') return;
        const { target, voice, language } = this.deps;
        this.finals = [];
        this.serverError = null;
        this.set({ ...DICTATION_IDLE });
        if (!target) {
            this.set({ block: 'needs_paired_pc' });
            return;
        }
        const id = `dictation-${++lastId}`;
        this.id = id;
        this.set({ phase: 'opening' });
        try {
            this.subs = [
                voice.addListener('onVoiceEvent', (e) => e.id === id && this.onServer(JSON.parse(e.json) as ServerEvent)),
                voice.addListener('onLevel', (e) => e.id === id && this.setLevel(e.mic)),
                voice.addListener('onPaused', (e) => e.id === id && this.onPaused(e.error, e.message)),
                voice.addListener('onClosed', (e) => e.id === id && void this.onClosed(e)),
            ];
            // Dictation plays nothing, so the volume is moot.
            await voice.open({ id, pcId: target.pcId, url: target.url, purpose: 'dictation', language, volume: 0, muted: false });
        } catch (err) {
            if (this.id !== id) return;
            await this.onOpenFailed(err);
            return;
        }
        // A pause or a close can land while open was still resolving; then the run is already over.
        if (this.id !== id) return;
        this.set({ phase: 'listening', startedAt: (this.deps.now ?? Date.now)() });
    }

    /** Tap on Stop, Send, or the end of the box: commits what is being recognized and puts the words in the box. */
    stop(): void {
        const id = this.id;
        if (!id || this.state.phase !== 'listening') return;
        if (!this.state.partial) {
            this.finish(id, false);
            return;
        }
        this.set({ phase: 'finishing' });
        try {
            this.deps.voice.send(id, JSON.stringify({ type: 'commit' }));
        } catch (err) {
            this.fail(id, { code: 'session_lost', detail: err instanceof Error ? err.message : String(err) }, true);
            return;
        }
        this.waiting = setTimeout(() => this.finish(id, true), FINAL_WAIT_MS);
    }

    /** The box went away: ends the run without putting anything anywhere. */
    dispose(): void {
        const id = this.id;
        if (id) this.teardown(id, false);
        this.listeners.clear();
        this.levelListeners.clear();
    }

    private onServer(event: ServerEvent): void {
        const id = this.id;
        if (!id) return;
        if (event.type === 'partial') {
            this.set({ partial: event.text });
        } else if (event.type === 'final') {
            const text = event.text.trim();
            if (text) this.finals.push(text);
            this.set({ committed: joined(this.finals), partial: '' });
            if (this.state.phase === 'finishing') this.finish(id, false);
        } else if (event.type === 'limit') {
            this.set({ limited: true });
            this.stop();
        } else if (event.type === 'error' && event.code !== 'tts_failed') {
            // The close that follows carries the code too; this keeps the server's own wording when it doesn't.
            this.serverError = { code: event.code, detail: event.detail ?? event.message };
        }
    }

    /** The words heard so far go in the box, unsent; a call or lock needs no notice. */
    private onPaused(error?: string, message?: string): void {
        const id = this.id;
        if (!id) return;
        if (error) {
            const code = isVoiceErrorCode(error) ? error : 'bad_request';
            this.fail(id, { code, detail: message ?? error }, true);
            return;
        }
        this.finish(id, true, false);
    }

    private async onClosed(closed: Parameters<typeof closedOutcome>[0]): Promise<void> {
        const id = this.id;
        if (!id) return;
        const outcome = closedOutcome(closed);
        if (outcome.kind === 'revoked' || (outcome.kind === 'failure' && outcome.failure.code === 'session_lost' && !closed.error && !this.serverError && closed.status === 401)) {
            await this.afterRefusal(id);
            return;
        }
        if (outcome.kind === 'failure') {
            if (outcome.networkFailure) this.deps.onNetworkFailure();
            const failure = this.serverError && outcome.failure.code === 'session_lost' ? this.serverError : outcome.failure;
            this.fail(id, failure, true);
        }
    }

    private async onOpenFailed(err: unknown): Promise<void> {
        const id = this.id;
        if (!id) return;
        const outcome = openOutcome(err);
        switch (outcome.kind) {
            case 'failure':
                if (outcome.networkFailure) this.deps.onNetworkFailure();
                this.fail(id, outcome.failure, false);
                return;
            case 'pin_mismatch':
            case 'repair':
                // The PC is no longer the one this phone paired with: pairing is the way on.
                this.teardown(id, false);
                this.set({ ...DICTATION_IDLE, block: 'needs_paired_pc' });
                return;
            case 'check_status':
                await this.afterRefusal(id);
                return;
            case 'paused':
                // onPaused carries the reason and ends the run.
                if (this.id === id) this.finish(id, true, false);
                return;
            case 'aborted':
                this.teardown(id, false);
                this.set({ ...DICTATION_IDLE });
        }
    }

    private async afterRefusal(id: string): Promise<void> {
        let failure: VoiceFailure;
        try {
            failure = await failureAfterRefusal(this.deps.probeStatus);
        } catch (err) {
            // The probe's own path already told the app the device is gone or still waiting.
            failure = { code: 'session_lost', detail: err instanceof Error ? err.message : String(err) };
        }
        if (this.id === id) this.fail(id, failure, true);
    }

    /** Ends the run and hands the words over: the finals, plus the partial when it was cut short. */
    private finish(id: string, withPartial: boolean, deliver = true): void {
        if (this.id !== id) return;
        const { partial } = this.state;
        const text = joined([...this.finals, ...(withPartial && partial ? [partial] : [])]);
        this.teardown(id, true);
        this.set({ ...DICTATION_IDLE, limited: this.state.limited });
        if (deliver || text) this.deps.onText(text);
    }

    private fail(id: string, failure: VoiceFailure, keepWords: boolean): void {
        if (this.id !== id) return;
        const text = keepWords ? joined([...this.finals, ...(this.state.partial ? [this.state.partial] : [])]) : '';
        this.teardown(id, true);
        this.set({ ...DICTATION_IDLE, error: failure });
        if (text) this.deps.onText(text);
    }

    private teardown(id: string, closeNative: boolean): void {
        if (this.waiting) clearTimeout(this.waiting);
        this.waiting = null;
        for (const s of this.subs) s.remove();
        this.subs = [];
        this.id = null;
        this.setLevel(0);
        if (closeNative) this.deps.voice.close(id).catch((e: unknown) => console.error("Couldn't close the dictation session", e));
        else this.deps.voice.close(id).catch(() => undefined);
    }
}
