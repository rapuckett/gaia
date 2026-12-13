// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useRef, useState } from 'react';

import { Composer, type ComposerControl } from '@/features/composer/Composer';
import { ConnectionOverride } from '@/features/pairing/routes';
import { Screen, Stack, Text, UIProvider } from '@/ui';

import { FakeSpeech } from './fakeSpeech';
import type { MicPermission } from './micPermission';
import { recognizerStopped, sceneOs } from './sceneText';
import { SpeechOverride } from './speech';

/** `no-pc`: dictation on a phone that isn't paired, which works the same. */
export type DictationScene = 'idle' | 'listening' | 'no-pc' | 'error' | 'limit';

export const DICTATION_SCENES: readonly DictationScene[] = ['idle', 'listening', 'no-pc', 'error', 'limit'];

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
        this.after(150, () => this.emitPartial('The demo moved to Thursday.'));
        this.after(400, () => this.emitPartial('The demo moved to Thursday. Who can bring the'));
    }
}

export function DictationSceneView({ scene }: { scene: DictationScene }) {
    const speech = useMemo(() => new ScriptedSpeech(scene), [scene]);
    useEffect(() => () => speech.dispose(), [speech]);
    const [text, setText] = useState(scene === 'idle' ? '' : 'Note for the team:');
    const composer = useRef<ComposerControl>(null);
    const pressed = useRef(false);
    // Press the mic once, as a tap would, so the scene shows its recording state without one; a dev double mount mustn't press twice.
    useEffect(() => {
        if (scene === 'idle' || pressed.current) return;
        pressed.current = true;
        composer.current?.toggleDictation();
    }, [scene]);
    return (
        <UIProvider>
            <SpeechOverride.Provider value={{ speech, os: sceneOs() }}>
                <ConnectionOverride.Provider value={scene === 'no-pc' ? null : PAIRED}>
                    <Screen scroll keyboard="avoid">
                        <Stack gap="md">
                            <Text role="caption" tone="muted">
                                {`dictation: ${scene}`}
                            </Text>
                            <Composer
                                value={text}
                                onChange={setText}
                                onSend={() => undefined}
                                micPermission={permission}
                                dictationLimitMs={scene === 'limit' ? 700 : undefined}
                                ref={composer}
                            />
                        </Stack>
                    </Screen>
                </ConnectionOverride.Provider>
            </SpeechOverride.Provider>
        </UIProvider>
    );
}
