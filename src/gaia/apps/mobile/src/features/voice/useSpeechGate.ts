// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { deviceLanguageCode, useLocaleCode } from '@/i18n/useT';

import { useSpeech } from './speech';
import { languageName, speechMessage, type SpeechMessage, type SpeechPlace } from './speechMessage';
import { pickLanguage, useVoicePrefs } from './voicePrefs';

export interface SpeechBlock {
    message: SpeechMessage;
    /** The language's name for `{language}`. */
    language?: string;
}

export interface SpeechGate {
    /** False while this build has no phone speech module: nothing to check. */
    active: boolean;
    /** Asks the phone whether it can recognize speech now; false, with `blocked` set, when it can't. */
    check(): Promise<boolean>;
    blocked: SpeechBlock | null;
    dismiss(): void;
}

/** Whether the phone can recognize speech on its own in the chosen language, and why not when it can't. */
export function useSpeechGate(place: SpeechPlace): SpeechGate {
    const { speech, os } = useSpeech();
    const saved = useVoicePrefs((s) => s.language);
    const appLocale = useLocaleCode();
    const [blocked, setBlocked] = useState<SpeechBlock | null>(null);
    const check = async (): Promise<boolean> => {
        if (!speech) return true;
        const languages = await speech.languages();
        const tag = pickLanguage(saved, appLocale, deviceLanguageCode(), languages.map((l) => l.tag));
        const availability = tag ? await speech.recognitionAvailability(tag) : ({ ok: false, reason: 'language_not_on_device', language: appLocale } as const);
        const message = speechMessage(availability, place, os);
        if (!message) return true;
        setBlocked({ message, language: message.language ? languageName(message.language, languages) : undefined });
        return false;
    };
    return { active: speech !== null, check, blocked, dismiss: () => setBlocked(null) };
}
