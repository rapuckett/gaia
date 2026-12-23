// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { requireOptionalNativeModule, type EventSubscription } from 'expo';
import { Platform } from 'react-native';

/**
 * The phone's own speech: recognition and text-to-speech that run on the device. No method sends audio or text anywhere, and
 * there is no server or cloud option: when the phone can't do it on the device, the call names why instead.
 */

export type SpeechUnavailable =
    /** Android below 12 only: "Android 12". iOS never reports it: on-device recognition exists since iOS 13 and the app needs 16.4+. */
    | { reason: 'os_too_old'; minimum: string }
    /** The fix: download the language in the OS settings. */
    | { reason: 'language_not_on_device'; language: string }
    | { reason: 'no_permission'; which: 'microphone' | 'speech' }
    /** Parental controls or device management. */
    | { reason: 'restricted' }
    /** Text-to-speech only. */
    | { reason: 'no_offline_voice'; language: string };

export type Availability = { ok: true } | ({ ok: false } & SpeechUnavailable);

/** `recognition` and `speech` say whether the phone has the language on the device; permissions are app-wide (see `requestPermissions`). */
export interface SpeechLanguage {
    tag: string;
    name: string;
    recognition: Availability;
    speech: Availability;
}
export interface SpeechVoice {
    id: string;
    name: string;
    language: string;
    quality: 'default' | 'enhanced' | 'premium';
}

export type SpeechListenError = SpeechUnavailable | { reason: 'failed'; detail: string };

/**
 * Why reading a reply aloud unasked would intrude: a call, Android's silent or vibrate mode, or other audio playing. iOS
 * never reports `silent`: an ambient `speak` obeys the ring switch itself.
 */
export type TalkBackBlocker = 'call' | 'silent' | 'otherAudio';

export interface GaiaSpeech {
    /** What this phone can do on the device, per language. */
    languages(): Promise<SpeechLanguage[]>;
    /** Permissions first (only a refused or restricted one counts; one never asked is asked by `listen`), then the language. */
    recognitionAvailability(tag: string): Promise<Availability>;
    speechAvailability(tag: string): Promise<Availability>;
    /** Mic + speech recognition; asks for any not yet asked. */
    requestPermissions(): Promise<Availability>;
    /** Resolves once listening; rejects with SpeechUnavailable. Events below. */
    listen(opts: { tag: string; partials: boolean }): Promise<void>;
    /** Resolves once the stop is asked for; the `final` event follows. */
    stopListening(): Promise<void>;
    /** No final result. */
    cancelListening(): Promise<void>;
    /** Offline voices only. */
    voices(tag?: string): Promise<SpeechVoice[]>;
    /**
     * Resolves when queued; rejects with `no_offline_voice` when the voice, or every voice for `tag`, needs the network. `rate` multiplies
     * the normal rate (1). `ambient` (iOS): play it in the ambient category, which the ring switch silences; otherwise it plays on silent.
     */
    speak(text: string, opts: { voiceId?: string; tag: string; rate?: number; ambient?: boolean }): Promise<void>;
    /** What would make an unasked reading intrude right now, or null. */
    talkBackBlocker(): Promise<TalkBackBlocker | null>;
    stopSpeaking(): Promise<void>;
    /** Someone began to speak, before any words are known. Android only: iOS has no such event, and its first `partial` is the earliest sign. */
    addListener(e: 'speechStart', cb: () => void): { remove(): void };
    addListener(e: 'partial', cb: (p: { text: string }) => void): { remove(): void };
    /** After `stopListening`, or when the recognizer ends on its own; '' when no speech was heard. */
    addListener(e: 'final', cb: (p: { text: string }) => void): { remove(): void };
    addListener(e: 'listenError', cb: (p: SpeechUnavailable | { reason: 'failed'; detail: string }) => void): { remove(): void };
    /** The mic level, 0..1, for a meter: not a calibrated level, and not comparable across platforms. */
    addListener(e: 'level', cb: (p: { rms: number }) => void): { remove(): void };
    addListener(e: 'speakStart' | 'speakEnd', cb: (p: { utteranceId: string }) => void): { remove(): void };
}

export type SpeechEvents = {
    speechStart: Record<string, never>;
    partial: { text: string };
    final: { text: string };
    listenError: SpeechListenError;
    level: { rms: number };
    speakStart: { utteranceId: string };
    speakEnd: { utteranceId: string };
};

export type SpeechEventName = keyof SpeechEvents;

/** The native module as it is: availabilities come back as plain objects, which `createGaiaSpeech` checks and turns into rejections. */
export interface NativeSpeech {
    languages(): Promise<unknown[]>;
    recognitionAvailability(tag: string): Promise<unknown>;
    speechAvailability(tag: string): Promise<unknown>;
    requestPermissions(): Promise<unknown>;
    listen(opts: { tag: string; partials: boolean }): Promise<unknown>;
    stopListening(): Promise<void>;
    cancelListening(): Promise<void>;
    voices(tag: string | null): Promise<unknown[]>;
    speak(text: string, opts: { voiceId: string | null; tag: string; rate: number; ambient: boolean }): Promise<unknown>;
    stopSpeaking(): Promise<void>;
    /** Absent from builds before talk-back checked the phone's state. */
    talkBackBlocker?(): Promise<unknown>;
    /** Absent from builds before the step log. */
    logStep?(line: string): void;
    addListener(event: string, listener: (payload: unknown) => void): EventSubscription;
}

const PERMISSIONS = ['microphone', 'speech'] as const;
const BLOCKERS = ['call', 'silent', 'otherAudio'] as const;
const QUALITIES = ['default', 'enhanced', 'premium'] as const;

function unreadable(what: string, raw: unknown): Error {
    return new Error(`gaia-speech sent ${what} this version of the app can't read: ${JSON.stringify(raw)}. Update the GAIA app.`);
}

function str(value: unknown): value is string {
    return typeof value === 'string' && value !== '';
}

function unavailableOf(raw: Record<string, unknown>): SpeechUnavailable | null {
    switch (raw.reason) {
        case 'os_too_old':
            return str(raw.minimum) ? { reason: 'os_too_old', minimum: raw.minimum } : null;
        case 'language_not_on_device':
            return str(raw.language) ? { reason: 'language_not_on_device', language: raw.language } : null;
        case 'no_permission':
            return PERMISSIONS.includes(raw.which as never) ? { reason: 'no_permission', which: raw.which as 'microphone' | 'speech' } : null;
        case 'restricted':
            return { reason: 'restricted' };
        case 'no_offline_voice':
            return str(raw.language) ? { reason: 'no_offline_voice', language: raw.language } : null;
        default:
            return null;
    }
}

/** A native availability, checked; anything else is a native/JS version mismatch and throws. */
export function parseAvailability(raw: unknown): Availability {
    if (raw && typeof raw === 'object') {
        const record = raw as Record<string, unknown>;
        if (record.ok === true) return { ok: true };
        if (record.ok === false) {
            const unavailable = unavailableOf(record);
            if (unavailable) return { ok: false, ...unavailable };
        }
    }
    throw unreadable('an availability', raw);
}

export function parseListenError(raw: unknown): SpeechListenError {
    if (raw && typeof raw === 'object') {
        const record = raw as Record<string, unknown>;
        if (record.reason === 'failed' && typeof record.detail === 'string') return { reason: 'failed', detail: record.detail };
        const unavailable = unavailableOf(record);
        if (unavailable) return unavailable;
    }
    throw unreadable('a listen error', raw);
}

export function parseTalkBackBlocker(raw: unknown): TalkBackBlocker | null {
    if (raw === null) return null;
    if (BLOCKERS.includes(raw as never)) return raw as TalkBackBlocker;
    throw unreadable('a talk-back blocker', raw);
}

function parseVoice(raw: unknown): SpeechVoice {
    const v = (raw ?? {}) as Record<string, unknown>;
    if (!str(v.id) || typeof v.name !== 'string' || !str(v.language) || !QUALITIES.includes(v.quality as never)) throw unreadable('a voice', raw);
    return { id: v.id, name: v.name, language: v.language, quality: v.quality as SpeechVoice['quality'] };
}

function parseLanguage(raw: unknown): SpeechLanguage {
    const l = (raw ?? {}) as Record<string, unknown>;
    if (!str(l.tag) || typeof l.name !== 'string') throw unreadable('a language', raw);
    return { tag: l.tag, name: l.name, recognition: parseAvailability(l.recognition), speech: parseAvailability(l.speech) };
}

export function isSpeechUnavailable(value: unknown): value is SpeechUnavailable {
    return !!value && typeof value === 'object' && !(value instanceof Error) && unavailableOf(value as Record<string, unknown>) !== null;
}

/** Resolves for ok; rejects with the SpeechUnavailable itself, as `listen` and `speak` promise. */
async function okOrReject(raw: unknown): Promise<void> {
    const availability = parseAvailability(raw);
    if (availability.ok) return;
    const { ok: _ok, ...unavailable } = availability;
    throw unavailable as SpeechUnavailable;
}

function parseEvent(event: SpeechEventName, payload: unknown): unknown {
    return event === 'listenError' ? parseListenError(payload) : payload;
}

/** GaiaSpeech over a native module, checking what it sends; null when this build has none, and then every call throws. */
export function createGaiaSpeech(native: NativeSpeech | null): GaiaSpeech {
    if (!native) {
        const message =
            Platform.OS === 'web'
                ? 'Speech needs the GAIA app on a phone or tablet.'
                : "This build of the GAIA app can't recognize or speak on the phone. Install the latest version.";
        const fail = (): never => {
            throw new Error(message);
        };
        return {
            languages: async () => fail(),
            recognitionAvailability: async () => fail(),
            speechAvailability: async () => fail(),
            requestPermissions: async () => fail(),
            listen: async () => fail(),
            stopListening: async () => fail(),
            cancelListening: async () => fail(),
            voices: async () => fail(),
            speak: async () => fail(),
            stopSpeaking: async () => fail(),
            // Nothing to intrude on where nothing can speak.
            talkBackBlocker: async () => null,
            addListener: () => fail(),
        };
    }
    return {
        languages: async () => (await native.languages()).map(parseLanguage),
        recognitionAvailability: async (tag) => parseAvailability(await native.recognitionAvailability(tag)),
        speechAvailability: async (tag) => parseAvailability(await native.speechAvailability(tag)),
        requestPermissions: async () => parseAvailability(await native.requestPermissions()),
        listen: async (opts) => okOrReject(await native.listen({ tag: opts.tag, partials: opts.partials })),
        stopListening: () => native.stopListening(),
        cancelListening: () => native.cancelListening(),
        voices: async (tag) => (await native.voices(tag ?? null)).map(parseVoice),
        speak: async (text, opts) =>
            okOrReject(await native.speak(text, { voiceId: opts.voiceId ?? null, tag: opts.tag, rate: opts.rate ?? 1, ambient: opts.ambient === true })),
        stopSpeaking: () => native.stopSpeaking(),
        talkBackBlocker: async () => {
            if (!native.talkBackBlocker) throw new Error("This build of the GAIA app can't tell whether the phone is in a call or on silent. Install the latest version.");
            return parseTalkBackBlocker(await native.talkBackBlocker());
        },
        addListener: (event: SpeechEventName, cb: (payload: never) => void) =>
            native.addListener(event, (payload) => (cb as (p: unknown) => void)(parseEvent(event, payload))),
    };
}

const native = Platform.OS === 'ios' || Platform.OS === 'android' ? requireOptionalNativeModule<NativeSpeech>('GaiaSpeech') : null;

/** One `GAIA_VOICE_STEP` line in the phone's log (the unified log on iOS, logcat on Android); never audio, transcripts or tokens. */
export function logVoiceStep(line: string): void {
    native?.logStep?.(line);
}

/** Whether this build has the native speech module. */
export const speechAvailable: boolean = native !== null;

// The type and the value share the name the voice features import.
// eslint-disable-next-line @typescript-eslint/no-redeclare
export const GaiaSpeech: GaiaSpeech = createGaiaSpeech(native);
