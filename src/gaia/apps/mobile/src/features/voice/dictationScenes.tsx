// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useRef, useState } from 'react';

import { ReadAloudButton, type ReadAloudControl } from '@/features/audio/ReadAloud';
import { useReadAloudStore } from '@/features/audio/readAloudStore';
import { startedTalkBack, stopTalkBack } from '@/features/audio/talkBack';
import { useT } from '@/i18n/useT';
import { Composer, type ComposerControl } from '@/features/composer/Composer';
import { ConnectionOverride } from '@/features/pairing/routes';
import { Screen, Stack, Text, UIProvider } from '@/ui';

import { FakeSpeech } from './fakeSpeech';
import type { MicPermission } from './micPermission';
import { recognizerStopped, sceneOs } from './sceneText';
import { SpeechOverride } from './speech';
import { useVoicePrefs } from './voicePrefs';

/** `no-pc`: dictation on a phone that isn't paired, which works the same. */
export type DictationScene = 'idle' | 'listening' | 'no-pc' | 'error' | 'limit' | 'sending' | 'sending-reduced' | 'near-empty' | 'reading';

export const DICTATION_SCENES: readonly DictationScene[] = ['idle', 'listening', 'no-pc', 'error', 'limit', 'sending', 'sending-reduced', 'near-empty', 'reading'];

/** Scenes that show the pause countdown held part-way: the ring at 60%, or Reduce Motion's dimmed Send and line. */
const HELD: Partial<Record<DictationScene, { fraction: number; reduced: boolean }>> = {
    sending: { fraction: 0.6, reduced: false },
    'sending-reduced': { fraction: 0.6, reduced: true },
};

/** Auto-send is on for the scenes about it and off for the rest, so a recognizer script never sends and clears the box mid-shot; the saved choice comes back on unmount. */
function useSceneAutoSend(on: boolean): void {
    useEffect(() => {
        const saved = useVoicePrefs.getState();
        useVoicePrefs.setState({ autoSend: on, hydrated: false });
        return () => useVoicePrefs.setState(saved, true);
    }, [on]);
}

const PAIRED = { baseUrl: 'https://192.168.1.20:4443', pcId: 'pc-gallery', pinned: true as const };
const permission: MicPermission = { get: async () => 'granted', request: async () => 'granted', openSettings: async () => undefined };

/** The phone's recognizer, playing a short script once the mic button starts it. */
class ScriptedSpeech extends FakeSpeech {
    private readonly timers = new Set<ReturnType<typeof setTimeout>>();

    constructor(private readonly scene: DictationScene) {
        super();
        this.finalText = 'The demo moved to Thursday. Who can bring the demo?';
    }

    /** Ends the script when its scene unmounts, so no timer outlives the screen. */
    dispose(): void {
        for (const timer of this.timers) clearTimeout(timer);
        this.timers.clear();
    }

    private after(ms: number, fn: () => void): void {
        const timer = setTimeout(() => {
            this.timers.delete(timer);
            fn();
        }, ms);
        this.timers.add(timer);
    }

    async listen(opts: { tag: string; partials: boolean }): Promise<void> {
        await super.listen(opts);
        const levels = setInterval(() => {
            if (!this.listening) return clearInterval(levels);
            this.emitLevel(Math.random() * 0.35);
        }, 120);
        this.timers.add(levels as unknown as ReturnType<typeof setTimeout>);
        if (this.scene === 'error') {
            this.after(300, () => this.emitListenError({ reason: 'failed', detail: recognizerStopped(sceneOs()) }));
            return;
        }
        if (this.scene === 'near-empty') {
            this.after(150, () => this.emitPartial('um'));
            return;
        }
        if (this.scene === 'sending' || this.scene === 'sending-reduced') {
            this.after(150, () => this.emitPartial('The demo moved to Thursday.'));
            this.after(300, () => this.emitPartial('The demo moved to Thursday. Who can bring the cake?'));
            return;
        }
        this.after(150, () => this.emitPartial('The demo moved to Thursday.'));
        this.after(400, () => this.emitPartial('The demo moved to Thursday. Who can bring the'));
    }
}

const READING_ID = 'scene:1';

/** A reply being read after a dictated message: the speaker button shows Stop reading, and the composer shows its chip. */
function useReadingScene(on: boolean): void {
    useEffect(() => {
        if (!on) return;
        useReadAloudStore.setState({ messageId: READING_ID, status: 'playing' });
        startedTalkBack(READING_ID);
        return () => {
            stopTalkBack();
            useReadAloudStore.setState({ messageId: null, status: null });
        };
    }, [on]);
}

function ReadingReply() {
    const t = useT();
    const active = useReadAloudStore((s) => s.messageId === READING_ID);
    const control: ReadAloudControl = { active, loading: false, label: active ? t('readAloud.stop') : t('readAloud.read'), toggle: stopTalkBack };
    return (
        <Stack gap="sm">
            <Text>The demo is moved to Thursday. Maya can bring the cake.</Text>
            <ReadAloudButton control={control} testID="scene-read-aloud" />
        </Stack>
    );
}

export function DictationSceneView({ scene }: { scene: DictationScene }) {
    const speech = useMemo(() => new ScriptedSpeech(scene), [scene]);
    useSceneAutoSend(scene === 'sending' || scene === 'sending-reduced' || scene === 'near-empty');
    useEffect(() => () => speech.dispose(), [speech]);
    useReadingScene(scene === 'reading');
    const [text, setText] = useState(scene === 'idle' || scene === 'near-empty' || scene === 'reading' ? '' : scene in HELD ? '' : 'Note for the team:');
    const composer = useRef<ComposerControl>(null);
    const pressed = useRef(false);
    // Press the mic once, as a tap would, so the scene shows its recording state without one; a dev double mount mustn't press twice.
    useEffect(() => {
        if (scene === 'idle' || scene === 'reading') return;
        let gone = false;
        // Waits for the phone's recognizer to answer, so a cold start (Android) can't tap before it is ready.
        void Promise.all([speech.languages(), speech.recognitionAvailability('en-US')]).then(() => {
            if (gone || pressed.current) return;
            pressed.current = true;
            composer.current?.toggleDictation();
        });
        return () => {
            gone = true;
        };
    }, [scene, speech]);
    return (
        <UIProvider>
            <SpeechOverride.Provider value={{ speech, os: sceneOs() }}>
                <ConnectionOverride.Provider value={scene === 'no-pc' ? null : PAIRED}>
                    <Screen scroll keyboard="avoid">
                        <Stack gap="md">
                            <Text role="caption" tone="muted">
                                {`dictation: ${scene}`}
                            </Text>
                            {scene === 'reading' ? <ReadingReply /> : null}
                            <Composer
                                value={text}
                                onChange={setText}
                                onSend={() => undefined}
                                micPermission={permission}
                                dictationLimitMs={scene === 'limit' ? 700 : undefined}
                                dictationHold={HELD[scene]}
                                ref={composer}
                            />
                        </Stack>
                    </Screen>
                </ConnectionOverride.Provider>
            </SpeechOverride.Provider>
        </UIProvider>
    );
}
