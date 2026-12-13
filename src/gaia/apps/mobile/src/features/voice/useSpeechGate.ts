// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { deviceLanguageCode, useLocaleCode } from '@/i18n/useT';

import { useSpeech } from './speech';
import { languageName, speechMessage, type SpeechMessage, type SpeechPlace } from './speechMessage';
import type { GaiaSpeech, SpeechLanguage, SpeechUnavailable } from './speechTypes';
import { pickLanguage, useVoicePrefs } from './voicePrefs';

export interface SpeechBlock {
    message: SpeechMessage;
    /** The language's name for `{language}`. */
    language?: string;
}

export interface SpeechGate {
    /** The phone's own speech, or null while this build has none: then there is no dictation or voice mode. */
    speech: GaiaSpeech | null;
    /** Asks the phone whether it can recognize speech now: the language tag to listen in, or null with `blocked` set. */
    check(): Promise<string | null>;
    /** The recognizer refused after the check (a permission turned off meanwhile): say why, as `check` would. */
    report(unavailable: SpeechUnavailable): void;
    blocked: SpeechBlock | null;
    dismiss(): void;
}

/** Whether the phone can recognize speech on its own in the chosen language, and why not when it can't. */
export function useSpeechGate(place: SpeechPlace): SpeechGate {
    const { speech, os } = useSpeech();
    const saved = useVoicePrefs((s) => s.language);
    const appLocale = useLocaleCode();
    const [blocked, setBlocked] = useState<SpeechBlock | null>(null);

    const block = (unavailable: SpeechUnavailable, languages: readonly SpeechLanguage[] | undefined) => {
        const message = speechMessage({ ok: false, ...unavailable }, place, os);
        if (message) setBlocked({ message, language: message.language ? languageName(message.language, languages) : undefined });
    };

    const check = async (): Promise<string | null> => {
        if (!speech) throw new Error("This build of the GAIA app can't recognize speech on the phone.");
        const languages = await speech.languages();
        const tag = pickLanguage(saved, appLocale, deviceLanguageCode(), languages.map((l) => l.tag));
        const availability = tag ? await speech.recognitionAvailability(tag) : ({ ok: false, reason: 'language_not_on_device', language: appLocale } as const);
        if (availability.ok && tag) return tag;
        if (!availability.ok) {
            const { ok: _ok, ...unavailable } = availability;
            block(unavailable as SpeechUnavailable, languages);
        }
        return null;
    };

    const report = (unavailable: SpeechUnavailable) => {
        if (!speech) return;
        speech.languages().then(
            (languages) => block(unavailable, languages),
            (err: unknown) => {
                console.warn("[voice] couldn't read the phone's languages for the message", err);
                block(unavailable, undefined);
            },
        );
    };

    return { speech, check, report, blocked, dismiss: () => setBlocked(null) };
}
