// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { FakeSpeech } from './fakeSpeech';
import { SpeechOverride, type SpeechOs } from './speech';
import type { Availability, SpeechLanguage, SpeechVoice } from './speechTypes';
import { hydrateVoicePrefs, useVoicePrefs } from './voicePrefs';

const OK: Availability = { ok: true };
export const missing = (tag: string): Availability => ({ ok: false, reason: 'language_not_on_device', language: tag });

export const LANGUAGES: SpeechLanguage[] = [
    { tag: 'en-US', name: 'English (United States)', recognition: OK, speech: OK },
    { tag: 'es-MX', name: 'Spanish (Mexico)', recognition: OK, speech: OK },
    { tag: 'ar-SA', name: 'Arabic (Saudi Arabia)', recognition: missing('ar-SA'), speech: OK },
    { tag: 'de-DE', name: 'German (Germany)', recognition: missing('de-DE'), speech: OK },
];

const VOICES: SpeechVoice[] = [
    { id: 'gallery.en-US.ava', name: 'Ava', language: 'en-US', quality: 'premium' },
    { id: 'gallery.en-US.evan', name: 'Evan', language: 'en-US', quality: 'enhanced' },
    { id: 'gallery.en-US.samantha', name: 'Samantha', language: 'en-US', quality: 'default' },
    { id: 'gallery.ar-SA.maged', name: 'Maged', language: 'ar-SA', quality: 'enhanced' },
];

/** The phone's speech in Settings › Voice: `ready` (English chosen), `not-downloaded` (Arabic chosen, not on the phone), `no-voice` (Spanish chosen, no voice). */
export type SpeechSettingsSeed = 'ready' | 'not-downloaded' | 'no-voice';

const CHOSEN: Record<SpeechSettingsSeed, string | null> = { ready: null, 'not-downloaded': 'ar-SA', 'no-voice': 'es-MX' };

export function galleryFake(): FakeSpeech {
    const fake = new FakeSpeech();
    fake.languageList = LANGUAGES.map((l) => ({ ...l }));
    fake.voiceList = VOICES.map((v) => ({ ...v }));
    return fake;
}

/** Puts a fake phone speech under its children, with the scene's language chosen; the saved choice comes back on unmount. */
export function SpeechScene({ seed, os = 'ios', fake, children }: { seed: SpeechSettingsSeed; os?: SpeechOs; fake?: FakeSpeech; children: ReactNode }) {
    const speech = useMemo(() => fake ?? galleryFake(), [fake]);
    const [seeded, setSeeded] = useState(false);
    useEffect(() => {
        let saved: ReturnType<typeof useVoicePrefs.getState> | null = null;
        let gone = false;
        // After the saved copy is read, so it can't land over the scene's; unhydrated, so the scene's choices aren't saved.
        void hydrateVoicePrefs().then(() => {
            if (gone) return;
            saved = useVoicePrefs.getState();
            useVoicePrefs.setState({ language: CHOSEN[seed], voiceId: null, hydrated: false });
            setSeeded(true);
        });
        return () => {
            gone = true;
            if (saved) useVoicePrefs.setState(saved, true);
        };
    }, [seed]);
    return seeded ? <SpeechOverride.Provider value={{ speech, os }}>{children}</SpeechOverride.Provider> : null;
}
