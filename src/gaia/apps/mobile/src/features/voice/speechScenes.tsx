// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';

import { Composer, type ComposerControl } from '@/features/composer/Composer';
import { setGalleryOfflineEngine, useGalleryOfflineEngineSet, useOfflineStore } from '@/features/offline/offlineStore';
import { ConnectionOverride } from '@/features/pairing/routes';
import { downloadState, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { Screen, Stack, Text, UIProvider } from '@/ui';

import type { FakeSpeech } from './fakeSpeech';
import type { MicPermission } from './micPermission';
import type { SpeechOs } from './speech';
import { languageName, speechMessage } from './speechMessage';
import { galleryFake, LANGUAGES, missing, SpeechScene } from './speechSettingsScene';
import type { Availability } from './speechTypes';
import { VoiceUnavailable } from './SpeechUnavailable';
import { VoiceNoTarget, useOfflineChoice } from './VoiceNoTarget';

const UNAVAILABLE: Record<'language' | 'old-os' | 'permission' | 'restricted', (fake: FakeSpeech) => void> = {
    language: (fake) => {
        fake.recognition['en-US'] = missing('en-US');
    },
    'old-os': (fake) => {
        fake.recognition['en-US'] = { ok: false, reason: 'os_too_old', minimum: 'Android 12' };
    },
    permission: (fake) => {
        fake.permission = { ok: false, reason: 'no_permission', which: 'speech' };
    },
    restricted: (fake) => {
        fake.recognition['en-US'] = { ok: false, reason: 'restricted' };
    },
};

type Reason = keyof typeof UNAVAILABLE;

/** `/dev/voice-speech?state=<name>`: the phone can't recognize speech (dictation and voice mode), and voice mode with no PC. */
export const SPEECH_SCENES = {
    'dictation-language-ios': { kind: 'dictation', reason: 'language', os: 'ios' },
    'dictation-language-android': { kind: 'dictation', reason: 'language', os: 'android' },
    'dictation-old-os': { kind: 'dictation', reason: 'old-os', os: 'android' },
    'dictation-permission': { kind: 'dictation', reason: 'permission', os: 'ios' },
    'dictation-restricted': { kind: 'dictation', reason: 'restricted', os: 'ios' },
    'dictation-restricted-android': { kind: 'dictation', reason: 'restricted', os: 'android' },
    'mode-language-ios': { kind: 'mode', reason: 'language', os: 'ios' },
    'mode-language-android': { kind: 'mode', reason: 'language', os: 'android' },
    'mode-old-os': { kind: 'mode', reason: 'old-os', os: 'android' },
    'mode-permission': { kind: 'mode', reason: 'permission', os: 'ios' },
    'mode-restricted': { kind: 'mode', reason: 'restricted', os: 'ios' },
    'mode-restricted-android': { kind: 'mode', reason: 'restricted', os: 'android' },
    'no-target-off': { kind: 'no-target', offline: 'off' },
    'no-target-not-ready': { kind: 'no-target', offline: 'notReady' },
    'no-target-ready': { kind: 'no-target', offline: 'ready' },
} as const satisfies Record<string, { kind: 'dictation' | 'mode'; reason: Reason; os: SpeechOs } | { kind: 'no-target'; offline: 'off' | 'ready' | 'notReady' }>;

export type SpeechSceneName = keyof typeof SPEECH_SCENES;
export const SPEECH_SCENE_NAMES = Object.keys(SPEECH_SCENES) as SpeechSceneName[];

const PAIRED = { baseUrl: 'https://192.168.1.20:4443', pcId: 'pc-gallery', pinned: true as const };
const granted: MicPermission = { get: async () => 'granted', request: async () => 'granted', openSettings: async () => undefined };
const none = () => undefined;

/** The composer with the mic pressed once, as a tap would, on a phone that can't recognize speech. */
function DictationUnavailable({ reason, os }: { reason: Reason; os: SpeechOs }) {
    const [fake] = useState(() => {
        const f = galleryFake(os);
        UNAVAILABLE[reason](f);
        return f;
    });
    return (
        <SpeechScene seed="ready" os={os} fake={fake}>
            <ConnectionOverride.Provider value={PAIRED}>
                <PressedComposer fake={fake} />
            </ConnectionOverride.Provider>
        </SpeechScene>
    );
}

function PressedComposer({ fake }: { fake: FakeSpeech }) {
    const [text, setText] = useState('Note for the team:');
    const composer = useRef<ComposerControl>(null);
    // The press waits for the fake to answer, so a cold start (Android) can't tap before it is ready; a dev double mount presses once.
    useEffect(() => {
        let gone = false;
        void Promise.all([fake.languages(), fake.recognitionAvailability('en-US')]).then(() => {
            if (!gone) composer.current?.toggleDictation();
        });
        return () => {
            gone = true;
        };
    }, [fake]);
    return (
        <Screen scroll keyboard="avoid">
            <Composer value={text} onChange={setText} onSend={none} micPermission={granted} ref={composer} />
        </Screen>
    );
}

/** Voice mode's screen in place of the orb, for the reason the phone gives. */
function ModeUnavailable({ reason, os }: { reason: Reason; os: SpeechOs }) {
    const [state, setState] = useState<{ availability: Availability } | null>(null);
    useEffect(() => {
        const fake = galleryFake(os);
        UNAVAILABLE[reason](fake);
        void fake.recognitionAvailability('en-US').then((availability) => setState({ availability }));
    }, [reason, os]);
    const message = state ? speechMessage(state.availability, 'voiceMode', os) : null;
    if (!message) return null;
    return <VoiceUnavailable message={message} language={message.language ? languageName(message.language, LANGUAGES) : undefined} onVoiceSettings={none} onClose={none} />;
}

const INITIAL_OFFLINE = useOfflineStore.getState();

/** The no-target card as voice mode shows it, on the fake offline engine for the switch-on states. */
function NoTarget({ offline }: { offline: 'off' | 'ready' | 'notReady' }) {
    const [fake] = useState(() => fakeOfflineEngine(READY_FOLDER, { download: downloadState(offline === 'ready' ? 'ready' : 'none'), smallDownload: downloadState('none', {}, 'small') }));
    const seeded = useGalleryOfflineEngineSet();
    useEffect(() => {
        if (offline === 'off') return;
        useOfflineStore.setState({ ...INITIAL_OFFLINE, enabled: true, hydrated: true }, true);
        setGalleryOfflineEngine(fake.native);
        return () => {
            setGalleryOfflineEngine(null);
            useOfflineStore.setState(INITIAL_OFFLINE, true);
        };
    }, [fake, offline]);
    if (offline !== 'off' && !seeded) return null;
    return <LiveNoTarget />;
}

function LiveNoTarget() {
    const offline = useOfflineChoice();
    return <VoiceNoTarget offline={offline} onPair={none} onUseOffline={none} onOpenOffline={none} onClose={none} />;
}

export function SpeechSceneView({ name }: { name: SpeechSceneName }) {
    const scene = SPEECH_SCENES[name];
    return (
        <UIProvider>
            {scene.kind === 'dictation' ? <DictationUnavailable reason={scene.reason} os={scene.os} /> : null}
            {scene.kind === 'mode' ? <ModeUnavailable reason={scene.reason} os={scene.os} /> : null}
            {scene.kind === 'no-target' ? <NoTarget offline={scene.offline} /> : null}
        </UIProvider>
    );
}

/** Lists the scenes when the name is unknown. */
export function SpeechSceneIndex({ state }: { state: string }) {
    return (
        <UIProvider>
            <Screen scroll>
                <Stack gap="sm" padding="lg">
                    <Text role="title">{`No speech scene "${state}"`}</Text>
                    {SPEECH_SCENE_NAMES.map((n) => (
                        <Text key={n}>{n}</Text>
                    ))}
                </Stack>
            </Screen>
        </UIProvider>
    );
}
