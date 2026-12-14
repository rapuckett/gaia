// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { deviceLanguageTag, useLocaleCode } from '@/i18n/useT';

import { useSpeech } from './speech';
import { languageName, speechMessage, type SpeechMessage, type SpeechPlace } from './speechMessage';
import type { Availability, GaiaSpeech, SpeechLanguage, SpeechUnavailable } from './speechTypes';
import { pickLanguage, quickLanguage, useVoicePrefs } from './voicePrefs';
import { timedStep, VoiceNotInBuild, voiceStep } from './voiceSteps';

export interface SpeechBlock {
    message: SpeechMessage;
    /** The language's name for `{language}`. */
    language?: string;
}

export interface SpeechGate {
    /** The phone's own speech, or null while this build has none: then a mic tap says so. */
    speech: GaiaSpeech | null;
    /**
     * Asks the phone whether it can recognize speech now: the language tag to listen in, or null with `blocked` set.
     * Rejects with VoiceNotInBuild, VoiceStepTimeout, or the phone's own error.
     */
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
    const step = `${place}.check`;

    // Shown at once; the language's name follows when the phone has listed its languages.
    const block = (unavailable: SpeechUnavailable, languages: readonly SpeechLanguage[] | undefined) => {
        const message = speechMessage({ ok: false, ...unavailable }, place, os);
        if (!message) throw new Error(`No message for the speech refusal ${unavailable.reason}.`);
        const tag = message.language;
        setBlocked({ message, language: tag ? languageName(tag, languages) : undefined });
        voiceStep(step, 'blocked', { reason: unavailable.reason });
        if (!tag || languages || !speech) return;
        timedStep('languages', speech.languages()).then(
            (listed) => setBlocked((b) => (b?.message === message ? { message, language: languageName(tag, listed) } : b)),
            (err: unknown) => console.warn("[voice] couldn't read the phone's languages for the message", err),
        );
    };

    const check = async (): Promise<string | null> => {
        voiceStep(step, 'start');
        if (!speech) {
            voiceStep(step, 'no_module');
            throw new VoiceNotInBuild();
        }
        const phone = deviceLanguageTag();
        let languages: SpeechLanguage[] | undefined;
        // Every language the phone knows is a slow read on iOS, so it's skipped when the phone's own tag will do.
        let tag = quickLanguage(saved, appLocale, phone);
        if (!tag) {
            languages = await timedStep('languages', speech.languages());
            tag = pickLanguage(saved, appLocale, phone, languages.map((l) => l.tag));
        }
        if (!tag) {
            block({ reason: 'language_not_on_device', language: appLocale }, languages);
            return null;
        }
        let availability: Availability = await timedStep('recognitionAvailability', speech.recognitionAvailability(tag), { tag });
        if (!availability.ok && availability.reason === 'language_not_on_device' && !saved && !languages) {
            // The recognizer may spell the phone's language differently; its own list decides.
            languages = await timedStep('languages', speech.languages());
            const listed = pickLanguage(null, appLocale, phone, languages.map((l) => l.tag));
            if (listed && listed !== tag) {
                tag = listed;
                availability = await timedStep('recognitionAvailability', speech.recognitionAvailability(tag), { tag });
            }
        }
        if (availability.ok) {
            voiceStep(step, 'ok', { tag });
            return tag;
        }
        const { ok: _ok, ...unavailable } = availability;
        block(unavailable as SpeechUnavailable, languages);
        return null;
    };

    return { speech, check, report: (unavailable) => block(unavailable, undefined), blocked, dismiss: () => setBlocked(null) };
}
