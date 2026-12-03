// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useRef, useState } from 'react';

import { Composer, type ComposerControl } from '@/features/composer/Composer';
import { ConnectionOverride } from '@/features/pairing/routes';
import { FakeVoice } from '@/test-support/fakeVoice';
import { Screen, Stack, Text, UIProvider } from '@/ui';

import type { MicPermission } from './micPermission';

export type DictationScene = 'idle' | 'listening' | 'interrupted' | 'needs-pc' | 'error' | 'limit';

export const DICTATION_SCENES: readonly DictationScene[] = ['idle', 'listening', 'interrupted', 'needs-pc', 'error', 'limit'];

const PAIRED = { baseUrl: 'https://192.168.1.20:4443', pcId: 'pc-gallery', pinned: true as const };
const permission: MicPermission = { get: async () => 'granted', request: async () => 'granted', openSettings: async () => undefined };

/** A fake engine that plays a short script after the mic button opens a session. */
class ScriptedVoice extends FakeVoice {
    constructor(private readonly scene: DictationScene) {
        super();
    }

    send(id: string, json: string): void {
        super.send(id, json);
        // The PC answers a commit with the final for what was being recognized.
        if ((JSON.parse(json) as { type: string }).type === 'commit') setTimeout(() => this.server(id, { type: 'final', text: 'who can bring the demo?' }), 100);
    }

    async open(options: Parameters<FakeVoice['open']>[0]): Promise<void> {
        await super.open(options);
        const { id } = options;
        const at = (ms: number, fn: () => void) => setTimeout(fn, ms);
        const levels = setInterval(() => {
            if (!this.isOpen(id)) return clearInterval(levels);
            this.level({ id, mic: Math.random() * 0.35, speech: 0 });
        }, 120);
        if (this.scene === 'error') {
            at(300, () => this.end({ id, code: 1011, reason: '', error: 'lemonade_unreachable', message: 'connection refused' }));
            return;
        }
        at(150, () => this.server(id, { type: 'final', text: 'The demo moved to Thursday.' }));
        at(400, () => this.server(id, { type: 'partial', text: 'who can bring the' }));
        if (this.scene === 'interrupted') at(560, () => this.pause(id, 'interruption'));
        if (this.scene === 'limit') at(560, () => this.server(id, { type: 'limit', seconds: 300 }));
    }
}

export function DictationSceneView({ scene }: { scene: DictationScene }) {
    const voice = useMemo(() => new ScriptedVoice(scene), [scene]);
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
            <ConnectionOverride.Provider value={scene === 'needs-pc' ? null : PAIRED}>
                <Screen scroll keyboard="avoid">
                    <Stack gap="md">
                        <Text role="caption" tone="muted">
                            {`dictation: ${scene}`}
                        </Text>
                        <Composer value={text} onChange={setText} onSend={() => undefined} voice={voice} micPermission={permission} ref={composer} />
                    </Stack>
                </Screen>
            </ConnectionOverride.Provider>
        </UIProvider>
    );
}

