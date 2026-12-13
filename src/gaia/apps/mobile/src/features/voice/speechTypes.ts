// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The gaia-speech module's types, as fixed in the on-device voice plan; this file goes once modules/gaia-speech lands.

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

export interface GaiaSpeech {
    languages(): Promise<SpeechLanguage[]>;
    recognitionAvailability(tag: string): Promise<Availability>;
    speechAvailability(tag: string): Promise<Availability>;
    requestPermissions(): Promise<Availability>;
    listen(opts: { tag: string; partials: boolean }): Promise<void>;
    stopListening(): Promise<void>;
    cancelListening(): Promise<void>;
    voices(tag?: string): Promise<SpeechVoice[]>;
    speak(text: string, opts: { voiceId?: string; tag: string; rate?: number }): Promise<void>;
    stopSpeaking(): Promise<void>;
    addListener(e: 'partial', cb: (p: { text: string }) => void): { remove(): void };
    addListener(e: 'final', cb: (p: { text: string }) => void): { remove(): void };
    addListener(e: 'listenError', cb: (p: SpeechUnavailable | { reason: 'failed'; detail: string }) => void): { remove(): void };
    addListener(e: 'level', cb: (p: { rms: number }) => void): { remove(): void };
    addListener(e: 'speakStart' | 'speakEnd', cb: (p: { utteranceId: string }) => void): { remove(): void };
}

export type SpeechEvents = {
    partial: { text: string };
    final: { text: string };
    listenError: SpeechListenError;
    level: { rms: number };
    speakStart: { utteranceId: string };
    speakEnd: { utteranceId: string };
};

export type SpeechEventName = keyof SpeechEvents;
