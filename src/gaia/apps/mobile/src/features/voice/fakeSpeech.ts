// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type {
    Availability,
    GaiaSpeech,
    SpeechEventName,
    SpeechEvents,
    SpeechLanguage,
    SpeechListenError,
    SpeechUnavailable,
    SpeechVoice,
    TalkBackBlocker,
} from '../../../modules/gaia-speech';

type Listener = (payload: never) => void;

export const FAKE_VOICES: SpeechVoice[] = [
    { id: 'fake.en-US.ava', name: 'Ava', language: 'en-US', quality: 'premium' },
    { id: 'fake.en-US.sam', name: 'Sam', language: 'en-US', quality: 'default' },
    { id: 'fake.ar-SA.maged', name: 'Maged', language: 'ar-SA', quality: 'enhanced' },
];

const OK: Availability = { ok: true };

function matches(language: string, tag: string): boolean {
    const a = language.toLowerCase();
    const b = tag.toLowerCase();
    return a === b || (!b.includes('-') && a.split('-')[0] === b);
}

/**
 * GaiaSpeech in memory, for jest and the gallery: records what was asked, and lets the caller script what the phone says
 * (availability per language, permissions, partials, the final text, errors, voices and speech events). It reaches nothing
 * outside this object.
 */
export class FakeSpeech implements GaiaSpeech {
    languageList: SpeechLanguage[] = [
        { tag: 'en-US', name: 'English (United States)', recognition: OK, speech: OK },
        { tag: 'ar-SA', name: 'Arabic (Saudi Arabia)', recognition: { ok: false, reason: 'language_not_on_device', language: 'ar-SA' }, speech: OK },
    ];
    voiceList: SpeechVoice[] = [...FAKE_VOICES];
    /** Set per tag; a tag that isn't set is ok. */
    recognition: Record<string, Availability> = {};
    /** Set per tag; a tag that isn't set is ok when a voice matches it, else no_offline_voice. */
    speech: Record<string, Availability> = {};
    /** What the permissions are now; `requestPermissions` turns it into `permissionAfterRequest` when that is set. */
    permission: Availability = OK;
    permissionAfterRequest: Availability | null = null;
    /** The next `listen` rejects with this. */
    listenRefusal: SpeechUnavailable | null = null;
    /** What `stopListening` finalizes with; defaults to the last partial. */
    finalText: string | null = null;
    /** Hold speech until `finishSpeaking`; otherwise each utterance starts and ends on the next ticks. */
    holdSpeech = false;
    /** What `talkBackBlocker` answers. */
    blocker: TalkBackBlocker | null = null;
    /** Calls that never answer, as a native call that hangs. */
    hang = new Set<'languages' | 'recognitionAvailability' | 'requestPermissions' | 'listen'>();
    /** Every call, in order, by name. */
    calls: string[] = [];

    listens: { tag: string; partials: boolean }[] = [];
    listening: { tag: string; partials: boolean } | null = null;
    stops = 0;
    cancels = 0;
    spoken: { text: string; voiceId?: string; tag: string; rate?: number; ambient?: boolean; utteranceId: string }[] = [];
    stopSpeakingCalls = 0;

    private lastPartial = '';
    private speaking: string[] = [];
    private nextUtterance = 1;
    private listeners = new Map<SpeechEventName, Set<Listener>>();

    private hung<T>(name: 'languages' | 'recognitionAvailability' | 'requestPermissions' | 'listen'): Promise<T> | null {
        this.calls.push(name);
        return this.hang.has(name) ? new Promise<T>(() => undefined) : null;
    }

    async languages(): Promise<SpeechLanguage[]> {
        const hung = this.hung<SpeechLanguage[]>('languages');
        if (hung) return hung;
        return this.languageList.map((l) => ({ ...l }));
    }

    async recognitionAvailability(tag: string): Promise<Availability> {
        const hung = this.hung<Availability>('recognitionAvailability');
        if (hung) return hung;
        return this.availabilityOf(tag);
    }

    private availabilityOf(tag: string): Availability {
        if (!this.permission.ok) return this.permission;
        return this.recognition[tag] ?? this.languageList.find((l) => l.tag === tag)?.recognition ?? OK;
    }

    async speechAvailability(tag: string): Promise<Availability> {
        const set = this.speech[tag];
        if (set) return set;
        return this.voiceList.some((v) => matches(v.language, tag)) ? OK : { ok: false, reason: 'no_offline_voice', language: tag };
    }

    async requestPermissions(): Promise<Availability> {
        const hung = this.hung<Availability>('requestPermissions');
        if (hung) return hung;
        if (this.permissionAfterRequest) this.permission = this.permissionAfterRequest;
        this.permissionAfterRequest = null;
        return this.permission;
    }

    async listen(opts: { tag: string; partials: boolean }): Promise<void> {
        this.listens.push({ ...opts });
        const hung = this.hung<void>('listen');
        if (hung) return hung;
        const refusal = this.listenRefusal ?? this.refusalFor(this.availabilityOf(opts.tag));
        this.listenRefusal = null;
        if (refusal) throw refusal;
        this.listening = { ...opts };
        this.lastPartial = '';
    }

    async stopListening(): Promise<void> {
        this.stops += 1;
        const was = this.listening;
        this.listening = null;
        if (!was) return;
        const text = this.finalText ?? this.lastPartial;
        this.finalText = null;
        void Promise.resolve().then(() => this.emit('final', { text }));
    }

    async cancelListening(): Promise<void> {
        this.cancels += 1;
        this.listening = null;
        this.finalText = null;
    }

    async voices(tag?: string): Promise<SpeechVoice[]> {
        return this.voiceList.filter((v) => tag === undefined || matches(v.language, tag)).map((v) => ({ ...v }));
    }

    async speak(text: string, opts: { voiceId?: string; tag: string; rate?: number; ambient?: boolean }): Promise<void> {
        if (opts.voiceId !== undefined) {
            if (!this.voiceList.some((v) => v.id === opts.voiceId)) throw new Error(`No voice ${opts.voiceId} on this phone.`);
        } else {
            const refusal = this.refusalFor(await this.speechAvailability(opts.tag));
            if (refusal) throw refusal;
        }
        const utteranceId = `fake-utterance-${this.nextUtterance++}`;
        this.spoken.push({ text, ...opts, utteranceId });
        this.speaking.push(utteranceId);
        void Promise.resolve().then(() => {
            if (!this.speaking.includes(utteranceId)) return;
            this.emit('speakStart', { utteranceId });
            if (!this.holdSpeech) void Promise.resolve().then(() => this.endUtterance(utteranceId));
        });
    }

    async talkBackBlocker(): Promise<TalkBackBlocker | null> {
        this.calls.push('talkBackBlocker');
        return this.blocker;
    }

    async stopSpeaking(): Promise<void> {
        this.stopSpeakingCalls += 1;
        for (const id of [...this.speaking]) this.endUtterance(id);
    }

    addListener(e: 'speechStart', cb: () => void): { remove(): void };
    addListener(e: 'partial', cb: (p: { text: string }) => void): { remove(): void };
    addListener(e: 'final', cb: (p: { text: string }) => void): { remove(): void };
    addListener(e: 'listenError', cb: (p: SpeechUnavailable | { reason: 'failed'; detail: string }) => void): { remove(): void };
    addListener(e: 'level', cb: (p: { rms: number }) => void): { remove(): void };
    addListener(e: 'speakStart' | 'speakEnd', cb: (p: { utteranceId: string }) => void): { remove(): void };
    addListener(e: SpeechEventName, cb: Listener): { remove(): void } {
        const set = this.listeners.get(e) ?? new Set<Listener>();
        this.listeners.set(e, set);
        set.add(cb);
        return { remove: () => set.delete(cb) };
    }

    /** Someone began to speak; Android's recognizer says so before any words. */
    emitSpeechStart(): void {
        if (this.listening) this.emit('speechStart', {});
    }

    /** The recognizer heard more; ignored unless listening with partials. */
    emitPartial(text: string): void {
        if (!this.listening) return;
        this.lastPartial = text;
        if (this.listening.partials) this.emit('partial', { text });
    }

    /** The recognizer ended on its own with this text. */
    emitFinal(text: string): void {
        if (!this.listening) return;
        this.listening = null;
        this.emit('final', { text });
    }

    /** The recognizer failed while listening; listening ends. */
    emitListenError(error: SpeechListenError): void {
        this.listening = null;
        this.emit('listenError', error);
    }

    emitLevel(rms: number): void {
        if (this.listening) this.emit('level', { rms });
    }

    /** Ends held speech: the oldest utterance, or all of them. */
    finishSpeaking(all = false): void {
        for (const id of all ? [...this.speaking] : this.speaking.slice(0, 1)) this.endUtterance(id);
    }

    get isSpeaking(): boolean {
        return this.speaking.length > 0;
    }

    listenerCount(e: SpeechEventName): number {
        return this.listeners.get(e)?.size ?? 0;
    }

    private endUtterance(utteranceId: string): void {
        const at = this.speaking.indexOf(utteranceId);
        if (at < 0) return;
        this.speaking.splice(at, 1);
        this.emit('speakEnd', { utteranceId });
    }

    private refusalFor(availability: Availability): SpeechUnavailable | null {
        if (availability.ok) return null;
        const { ok: _ok, ...unavailable } = availability;
        return unavailable as SpeechUnavailable;
    }

    private emit<E extends SpeechEventName>(e: E, payload: SpeechEvents[E]): void {
        for (const cb of [...(this.listeners.get(e) ?? [])]) (cb as (p: SpeechEvents[E]) => void)(payload);
    }
}
