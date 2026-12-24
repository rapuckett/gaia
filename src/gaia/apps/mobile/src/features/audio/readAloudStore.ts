// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import { MAX_SPEECH_CHARS, speechPieces } from '@webui/utils/speechText';

import { deviceLanguageCode } from '@/i18n/useT';
import { isSpeechUnavailable, type GaiaSpeech, type SpeechUnavailable } from '@/features/voice/speechTypes';
import { pickLanguage } from '@/features/voice/voicePrefs';

import { soundOn } from './appSound';

/** `loading`: queued on the phone's voice, not yet heard. */
export type ReadAloudStatus = 'loading' | 'playing';

/** `phone`: the phone can't speak it on its own (`cause` says why). `nothing`: the reply is only code. `other`: the voice failed. */
export type ReadAloudErrorKind = 'phone' | 'nothing' | 'other';

export type ReadAloudError =
    | { messageId: string; kind: 'phone'; cause: SpeechUnavailable }
    | { messageId: string; kind: 'nothing'; cause: null }
    | { messageId: string; kind: 'other'; cause: unknown };

/** How a reply is read: the voice chosen in Settings › Voice, at the read-aloud speed. */
export interface ReadAloudVoice {
    /** The language chosen in Settings › Voice, else null for the app's or the phone's own. */
    language: string | null;
    appLocale: string;
    voiceId: string | null;
    /** 1 is normal. */
    rate: number;
    /** iOS: the ring switch silences it. Only talk-back asks for this; a reading the person asked for plays on silent. */
    ambient?: boolean;
}

interface ReadAloudState {
    /** The reply (`<session>:<message>`) or preview being read, or null. */
    messageId: string | null;
    status: ReadAloudStatus | null;
    error: ReadAloudError | null;
    read: (speech: GaiaSpeech, messageId: string, markdown: string, voice: ReadAloudVoice) => Promise<void>;
    stop: () => void;
    clearError: () => void;
}

/** One reading; replaced, never reused, when another starts. */
let run: { speech: GaiaSpeech; subs: { remove(): void }[]; quiet(): void } | null = null;

function endRun(): void {
    for (const sub of run?.subs ?? []) sub.remove();
    run?.quiet();
    run = null;
}

/** Reads one reply aloud at a time on the phone's own voice: every piece is queued, and the read ends with the last one. */
export const useReadAloudStore = create<ReadAloudState>((set, get) => ({
    messageId: null,
    status: null,
    error: null,

    stop: () => {
        const was = run;
        endRun();
        set({ messageId: null, status: null });
        was?.speech.stopSpeaking().catch((err: unknown) => console.warn("[read aloud] couldn't stop the phone's voice", err));
    },

    clearError: () => set({ error: null }),

    read: async (speech, messageId, markdown, voice) => {
        get().stop();
        const pieces = speechPieces(markdown, MAX_SPEECH_CHARS);
        if (pieces.length === 0) {
            set({ error: { messageId, kind: 'nothing', cause: null } });
            return;
        }
        const mine: NonNullable<typeof run> = { speech, subs: [], quiet: soundOn() };
        run = mine;
        set({ messageId, status: 'loading', error: null });
        // Only utterances that start during this read are its own: the last one stopped can still report its end.
        const started = new Set<string>();
        let ended = 0;
        mine.subs.push(
            speech.addListener('speakStart', ({ utteranceId }) => {
                if (run !== mine) return;
                started.add(utteranceId);
                set({ status: 'playing' });
            }),
            // An Android voice error also ends an utterance: either way the read is over once all have.
            speech.addListener('speakEnd', ({ utteranceId }) => {
                if (run !== mine || !started.has(utteranceId) || ++ended < pieces.length) return;
                endRun();
                set({ messageId: null, status: null });
            }),
        );
        try {
            const languages = await speech.languages();
            if (run !== mine) return;
            const tag = pickLanguage(voice.language, voice.appLocale, deviceLanguageCode(), languages.map((l) => l.tag));
            if (!tag) {
                get().stop();
                set({ error: { messageId, kind: 'phone', cause: { reason: 'no_offline_voice', language: voice.appLocale } } });
                return;
            }
            for (const piece of pieces) {
                if (run !== mine) return;
                await speech.speak(piece, { tag, voiceId: voice.voiceId ?? undefined, rate: voice.rate, ambient: voice.ambient === true });
            }
        } catch (err) {
            if (run !== mine) return;
            get().stop();
            set({ error: isSpeechUnavailable(err) ? { messageId, kind: 'phone', cause: err } : { messageId, kind: 'other', cause: err } });
        }
    },
}));
