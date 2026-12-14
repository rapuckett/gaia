// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isSpeechUnavailable, type GaiaSpeech, type SpeechListenError, type SpeechUnavailable } from './speechTypes';
import { timedStep, VoiceNotInBuild, VoiceStepTimeout, voiceStep, type TimedStep } from './voiceSteps';

/** `opening` is the recognizer starting: the mic button is busy. */
export type DictationPhase = 'idle' | 'opening' | 'listening' | 'finishing';

/** The recognizer stopped for a reason other than the phone lacking something (those go to `onUnavailable`). */
export interface DictationFailure {
    detail: string;
    /** The phone's call that never answered, when that is why. */
    hung?: TimedStep;
}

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
    error: DictationFailure | null;
}

export const DICTATION_IDLE: DictationState = { phase: 'idle', committed: '', partial: '', startedAt: null, limited: false, error: null };

/** How long to wait for the last words after Stop before using what was shown. */
export const FINAL_WAIT_MS = 4000;

/** Dictation stops itself after this long, as the PC's did. */
export const DICTATION_LIMIT_MS = 5 * 60_000;

export interface DictationDeps {
    /** The phone's own recognizer: nothing heard leaves the phone. Null in a build without it, which offers no dictation. */
    speech: GaiaSpeech | null;
    /** The words heard, to put in the box: called once per run, with the final text (and the partial, when it was cut short). */
    onText(text: string): void;
    /** The phone can't recognize speech on its own now (permission, language, OS); the caller says why. */
    onUnavailable(unavailable: SpeechUnavailable): void;
    now?(): number;
    /** DICTATION_LIMIT_MS unless a gallery scene shortens it. */
    limitMs?: number;
}

const joined = (parts: string[]) => parts.join(' ').replace(/\s+/g, ' ').trim();
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

let lastRun = 0;

/** One dictation at a time: listens on the phone's own recognizer, with partials, and keeps the words heard. */
export class Dictation {
    private state = DICTATION_IDLE;
    private level = 0;
    private run = 0;
    private finals: string[] = [];
    private waiting: ReturnType<typeof setTimeout> | null = null;
    private cap: ReturnType<typeof setTimeout> | null = null;
    private subs: { remove(): void }[] = [];
    private listeners = new Set<() => void>();
    private levelListeners = new Set<() => void>();
    private deps: DictationDeps;

    constructor(deps: DictationDeps) {
        this.deps = deps;
    }

    setDeps(deps: DictationDeps): void {
        this.deps = deps;
    }

    private speech(): GaiaSpeech {
        if (!this.deps.speech) throw new VoiceNotInBuild();
        return this.deps.speech;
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
        this.set({ error: null, limited: false });
    }

    /** Listens in `tag`, a language the phone has on the device. Throws when a run is already going. */
    async start(tag: string): Promise<void> {
        if (this.run || this.state.phase !== 'idle') {
            voiceStep('dictation.start', 'busy', { phase: this.state.phase });
            throw new Error(`Dictation is already ${this.state.phase === 'idle' ? 'starting' : this.state.phase}.`);
        }
        const speech = this.speech();
        const run = ++lastRun;
        this.run = run;
        this.finals = [];
        this.set({ ...DICTATION_IDLE, phase: 'opening' });
        this.subs = [
            speech.addListener('partial', ({ text }) => this.run === run && this.set({ partial: text })),
            speech.addListener('final', ({ text }) => this.run === run && this.onFinal(run, text)),
            speech.addListener('listenError', (e) => this.run === run && this.onError(run, e)),
            speech.addListener('level', ({ rms }) => this.run === run && this.setLevel(rms)),
        ];
        try {
            // The speech prompt waits on the person, so it comes before the listen that has to answer quickly.
            const permission = await timedStep('requestPermissions', speech.requestPermissions());
            if (!permission.ok) {
                const { ok: _ok, ...refused } = permission;
                throw refused as SpeechUnavailable;
            }
            if (this.run !== run) return;
            await timedStep('listen', speech.listen({ tag, partials: true }), { tag });
        } catch (err) {
            if (this.run !== run) return;
            const hung = err instanceof VoiceStepTimeout ? err.step : undefined;
            this.teardown(run, hung !== undefined);
            this.set({ ...DICTATION_IDLE });
            if (isSpeechUnavailable(err)) this.deps.onUnavailable(err);
            else this.set({ error: { detail: messageOf(err), hung } });
            return;
        }
        // The recognizer can end or fail while listen was still resolving; then the run is already over.
        if (this.run !== run) return;
        voiceStep('dictation', 'listening', { tag });
        this.set({ phase: 'listening', startedAt: (this.deps.now ?? Date.now)() });
        this.cap = setTimeout(() => {
            if (this.run !== run) return;
            this.set({ limited: true });
            this.stop();
        }, this.deps.limitMs ?? DICTATION_LIMIT_MS);
    }

    /** Tap on Stop, Send, or the end of the box: asks the recognizer for its final words and puts them in the box. */
    stop(): void {
        const run = this.run;
        if (!run || this.state.phase !== 'listening') return;
        this.set({ phase: 'finishing' });
        this.speech().stopListening().catch((err: unknown) => this.fail(run, messageOf(err)));
        this.waiting = setTimeout(() => this.finish(run, true), FINAL_WAIT_MS);
    }

    /** The box went away: ends the run without putting anything anywhere. */
    dispose(): void {
        if (this.run) this.teardown(this.run, true);
        this.listeners.clear();
        this.levelListeners.clear();
    }

    /** iOS ends a recognition on its own after a pause; Android after silence. Either way the run is over. */
    private onFinal(run: number, raw: string): void {
        const text = raw.trim();
        voiceStep('dictation', 'final', { heard: text !== '' });
        if (text) this.finals.push(text);
        this.set({ committed: joined(this.finals), partial: '' });
        this.finish(run, false);
    }

    private onError(run: number, error: SpeechListenError): void {
        voiceStep('dictation', 'listenError', { reason: error.reason });
        if (error.reason === 'failed') {
            this.fail(run, error.detail);
            return;
        }
        const words = joined([...this.finals, ...(this.state.partial ? [this.state.partial] : [])]);
        this.teardown(run, false);
        this.set({ ...DICTATION_IDLE });
        if (words) this.deps.onText(words);
        this.deps.onUnavailable(error);
    }

    /** Ends the run and hands the words over: the finals, plus the partial when it was cut short. */
    private finish(run: number, withPartial: boolean): void {
        if (this.run !== run) return;
        const { partial, limited } = this.state;
        const text = joined([...this.finals, ...(withPartial && partial ? [partial] : [])]);
        // Cut short by the wait: the recognizer may still be running.
        this.teardown(run, withPartial);
        this.set({ ...DICTATION_IDLE, limited });
        this.deps.onText(text);
    }

    private fail(run: number, detail: string): void {
        if (this.run !== run) return;
        const text = joined([...this.finals, ...(this.state.partial ? [this.state.partial] : [])]);
        this.teardown(run, true);
        this.set({ ...DICTATION_IDLE, error: { detail } });
        if (text) this.deps.onText(text);
    }

    private teardown(run: number, cancel: boolean): void {
        if (this.run !== run) return;
        if (this.waiting) clearTimeout(this.waiting);
        if (this.cap) clearTimeout(this.cap);
        this.waiting = null;
        this.cap = null;
        for (const s of this.subs) s.remove();
        this.subs = [];
        this.run = 0;
        this.setLevel(0);
        if (cancel) this.speech().cancelListening().catch((e: unknown) => console.error("Couldn't stop the phone's speech recognizer", e));
    }
}
