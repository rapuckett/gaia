// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQuery } from '@tanstack/react-query';

import { deviceLanguageCode, useLocaleCode, type Translate } from '@/i18n/useT';

import type { SpeechOs } from './speech';

import type { GaiaSpeech, SpeechLanguage, SpeechVoice } from './speechTypes';
import { pickLanguage, useVoicePrefs } from './voicePrefs';

const KEY = 'phone-speech';

/** The languages this phone handles on the device; nothing in a build without the phone's speech. */
export function usePhoneLanguages(speech: GaiaSpeech | null) {
    return useQuery({ queryKey: [KEY, 'languages'], queryFn: () => speech!.languages(), enabled: speech !== null });
}

/** This phone's offline voices for a language. */
export function usePhoneVoices(speech: GaiaSpeech, tag: string | null) {
    return useQuery({ queryKey: [KEY, 'voices', tag], queryFn: () => speech.voices(tag ?? undefined), enabled: tag !== null });
}

/** The language speech is recognized in: the one chosen in Settings › Voice, else the app's or the phone's own. */
export function useRecognitionLanguage(languages: readonly SpeechLanguage[] | undefined): string | null {
    const saved = useVoicePrefs((s) => s.language);
    const appLocale = useLocaleCode();
    return pickLanguage(saved, appLocale, deviceLanguageCode(), (languages ?? []).map((l) => l.tag));
}

export interface NamedVoice extends SpeechVoice {
    /** What the list shows: the voice's own name on iOS; on Android, which has none, "{language} voice {n}". */
    label: string;
    /** For a screen reader only: Android's raw voice id, which is no name to show. */
    hint?: string;
}

/**
 * Android voices carry only an id, so each gets "{language} voice {n}", numbered by id within its language: the same voice
 * keeps the same number however often the list is read. iOS voices keep their own names.
 */
export function namedVoices(voices: readonly SpeechVoice[], os: SpeechOs, languageOf: (tag: string) => string, t: Translate): NamedVoice[] {
    if (os !== 'android') return voices.map((v) => ({ ...v, label: v.name }));
    const sorted = [...voices].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const counts = new Map<string, number>();
    return sorted.map((v) => {
        const n = (counts.get(v.language) ?? 0) + 1;
        counts.set(v.language, n);
        return { ...v, label: t.bare('mobileApp.voice.androidVoiceName', { language: languageOf(v.language), n }), hint: v.id };
    });
}

/** The voice replies are read in: the chosen one while the phone still has it, else the phone's first for the language. */
export function pickVoice(saved: string | null, voices: readonly SpeechVoice[]): string | null {
    return voices.find((v) => v.id === saved)?.id ?? voices[0]?.id ?? null;
}
