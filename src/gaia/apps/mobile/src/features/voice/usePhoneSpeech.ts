// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQuery } from '@tanstack/react-query';

import { deviceLanguageCode, useLocaleCode } from '@/i18n/useT';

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

/** The voice replies are read in: the chosen one while the phone still has it, else the phone's first for the language. */
export function pickVoice(saved: string | null, voices: readonly SpeechVoice[]): string | null {
    return voices.find((v) => v.id === saved)?.id ?? voices[0]?.id ?? null;
}
