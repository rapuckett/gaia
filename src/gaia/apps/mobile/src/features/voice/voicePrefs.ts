// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

const KEY = 'gaia.mobile.voicePrefs';

export interface VoicePrefs {
    /** The language this phone recognizes speech in, as a BCP 47 tag; null until chosen. */
    language: string | null;
    /** The on-device voice replies are read in; null until chosen. */
    voiceId: string | null;
    /** Dictation sends the message after a pause; off leaves the words for review. */
    autoSend: boolean;
    /** A dictated message's reply is read aloud. */
    talkBack: boolean;
}

interface VoicePrefsState extends VoicePrefs {
    /** True once the saved copy has been read; a change made earlier would be written over it. */
    hydrated: boolean;
    setLanguage(tag: string): void;
    setVoice(id: string): void;
    setAutoSend(on: boolean): void;
    setTalkBack(on: boolean): void;
}

export function parseVoicePrefs(raw: string | null): VoicePrefs {
    if (!raw) return { language: null, voiceId: null, autoSend: true, talkBack: true };
    const parsed: unknown = JSON.parse(raw);
    const record = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    return {
        language: typeof record.language === 'string' && record.language ? record.language : null,
        voiceId: typeof record.voiceId === 'string' && record.voiceId ? record.voiceId : null,
        autoSend: record.autoSend !== false,
        talkBack: record.talkBack !== false,
    };
}

/** Settings › Voice's choices, kept on this phone: they never go to the PC. */
export const useVoicePrefs = create<VoicePrefsState>((set) => ({
    language: null,
    voiceId: null,
    autoSend: true,
    talkBack: true,
    hydrated: false,
    // A new language's voices differ, so the old voice choice goes with it.
    setLanguage: (language) => set((s) => (s.language === language ? s : { language, voiceId: null })),
    setVoice: (voiceId) => set({ voiceId }),
    setAutoSend: (autoSend) => set({ autoSend }),
    setTalkBack: (talkBack) => set({ talkBack }),
}));

useVoicePrefs.subscribe((state, prev) => {
    if (!state.hydrated || (state.language === prev.language && state.voiceId === prev.voiceId && state.autoSend === prev.autoSend && state.talkBack === prev.talkBack)) return;
    AsyncStorage.setItem(KEY, JSON.stringify({ language: state.language, voiceId: state.voiceId, autoSend: state.autoSend, talkBack: state.talkBack })).catch((err: unknown) => {
        console.error(`Could not save the voice settings: ${err instanceof Error ? err.message : String(err)}`);
    });
});

export function hydrateVoicePrefs(): Promise<void> {
    return AsyncStorage.getItem(KEY)
        .then((raw) => useVoicePrefs.setState({ ...parseVoicePrefs(raw), hydrated: true }))
        .catch((err: unknown) => {
            console.error(`Could not read the saved voice settings; using the defaults: ${err instanceof Error ? err.message : String(err)}`);
            useVoicePrefs.setState({ hydrated: true });
        });
}

void hydrateVoicePrefs();

const base = (tag: string) => tag.toLowerCase().split('-')[0];

/**
 * The recognition language in use: the saved one, else the app's language where the phone has it (in the phone's own
 * region when the phone speaks that language), else the phone's own, else the first.
 */
export function pickLanguage(saved: string | null, appLocale: string, phoneLocale: string, tags: string[]): string | null {
    if (saved) return saved;
    const exact = (locale: string) => tags.find((tag) => tag.toLowerCase() === locale.toLowerCase());
    const match = (locale: string) =>
        exact(locale) ?? (base(phoneLocale) === base(locale) ? exact(phoneLocale) : undefined) ?? tags.find((tag) => base(tag) === base(locale));
    return match(appLocale) ?? match(phoneLocale) ?? tags[0] ?? null;
}

/**
 * The language to ask about without reading every language the phone knows: the saved one, else the phone's own tag
 * when the app speaks its language. Null when only the full list can tell.
 */
export function quickLanguage(saved: string | null, appLocale: string, phoneLocale: string): string | null {
    if (saved) return saved;
    return phoneLocale.includes('-') && base(phoneLocale) === base(appLocale) ? phoneLocale : null;
}
