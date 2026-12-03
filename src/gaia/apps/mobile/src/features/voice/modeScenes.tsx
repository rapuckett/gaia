// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import type { GaiaNotification } from '@webui/types/agent';
import { agentEventToStep } from '@webui/utils/streamSteps.core';
import { VoiceReplyInvalidError } from '@webui/utils/voiceReply.core';
import type { VoiceErrorCode } from '@webui/voice/protocol';
import type { VoiceTurnTap } from '@webui/voice/turnTap.core';

import type { Message, StreamEvent, VoiceSettings, VoiceStatus } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useT, type Translate } from '@/i18n/useT';
import { Screen, SheetScope, UIProvider } from '@/ui';

import { AssistantBubble } from '../chat/messages/AssistantBubble';
import { PermissionPrompt } from '../chat/permission/PermissionPrompt';
import { FakeVoiceNative, voiceRejection } from './fakeVoiceNative';
import { createVoiceLoop, feedTap } from './voiceLoop';
import { VoiceScreen } from './VoiceScreen';

const SPEECH = {
    voice: 'af_heart', speed: 100, auto: false, min_speed: 50, max_speed: 200,
    voices: [{ id: 'af_heart', name: 'Heart', accent: 'american', gender: 'female', quality: 'A' }],
} as const;
const SETTINGS: VoiceSettings = {
    language: null, asr_model: 'auto', turn_taking: 'hands_free', silence_ms: 700, status_updates: true, captions: true, wake_word: true, volume: 80, chime: true,
} as VoiceSettings;
const STATUS: VoiceStatus = {
    asr_model: 'Moonshine-Tiny-Streaming', captions: true, language: 'en', ready: true, silence_ms: 700, speaks: true, status_updates: true,
    tts_model: 'kokoro-v1', turn_taking: 'hands_free', volume: 80, chime: true, wake_word: true,
    models: [
        { id: 'Moonshine-Tiny-Streaming', purpose: 'transcription', downloaded: true, size_gb: 0.15 },
        { id: 'kokoro-v1', purpose: 'tts', downloaded: true, size_gb: 0.34 },
    ],
} as VoiceStatus;

const ASK = 'Find last week\'s invoices in my Downloads and total them.';
const SPOKEN = 'You had four invoices last week, totaling $3,412.50. The biggest is from Northwind.';
const DETAIL = [
    '| Vendor | File | Total |',
    '| --- | --- | ---: |',
    '| Northwind | invoice-northwind-1026.pdf | $1,980.00 |',
    '| Contoso Print | INV-88213.pdf | $712.50 |',
    '| Fabrikam Cloud | fabrikam_oct.pdf | $455.00 |',
    '| Litware | litware-invoice-1031.pdf | $265.00 |',
].join('\n');

/** Plays the PC and the platform for one scene. */
interface Stage {
    engine: FakeVoiceNative;
    /** Runs the chat's side of a voice turn. */
    feed(...events: StreamEvent[]): void;
    hold(): void;
    sheet?: 'work' | 'settings';
}

interface VoiceScene {
    status?: Partial<VoiceStatus>;
    /** Not a paired PC. */
    unpaired?: boolean;
    readStatusFails?: unknown;
    openError?: string;
    prompt?: boolean;
    sheet?: 'work' | 'settings';
    /** Five minutes of standby, without waiting five minutes. */
    standbyPauseMs?: number;
    /** Stops at warming: the socket never says ready. */
    noReady?: boolean;
    play?(stage: Stage, controls: { primaryAction(): void; toggleMute(): void; setCaptions(on: boolean): void; holdStart(): void }): void;
}

const event = (e: Record<string, unknown>) => e as unknown as StreamEvent;

function aTurn(stage: Stage): void {
    stage.engine.server({ type: 'speech_started' });
    stage.engine.server({ type: 'final', text: ASK });
    stage.feed(
        event({ type: 'commentary', content: "Let me look in your Downloads for last week's invoices." }),
        event({ type: 'tool_start', tool: 'search_files', tool_args: { pattern: '~/Downloads/*invoice*' } }),
        event({ type: 'tool_result', summary: '4 PDFs found', success: true }),
        event({ type: 'tool_start', tool: 'read_file', tool_args: { path: '~/Downloads/invoice-northwind-1026.pdf' } }),
        event({ type: 'tool_result', summary: '4 totals extracted', success: true }),
        event({ type: 'chunk', content: `<spoken>${SPOKEN}</spoken>\n\n${DETAIL}` }),
    );
}

function speaking(stage: Stage): void {
    aTurn(stage);
    stage.engine.server({ type: 'speaking', kind: 'spoken' });
    stage.engine.server({ type: 'spoken_piece', kind: 'spoken', text: SPOKEN });
    stage.engine.speech(24_000 * 6);
    stage.engine.play(24_000 * 1);
}

const fails = (code: VoiceErrorCode): VoiceScene => ({ play: ({ engine }) => engine.end({ code: 1000, reason: '', error: code, message: `the PC reported ${code}` }) });

export const VOICE_SCENES: Record<string, VoiceScene> = {
    warming: { noReady: true },
    listening: { play: ({ engine }) => (engine.server({ type: 'speech_started' }), engine.server({ type: 'partial', text: "Find last week's invoices in my" })) },
    thinking: { play: (stage) => (stage.engine.server({ type: 'final', text: ASK })) },
    speaking: { play: speaking },
    paused: { play: (stage, c) => (aTurn(stage), stage.feed(event({ type: 'done' })), c.primaryAction()) },
    standby: { play: ({ engine }) => engine.server({ type: 'final', text: 'GAIA, go to sleep' }) },
    'standby-paused': { standbyPauseMs: 100, play: ({ engine }) => engine.server({ type: 'final', text: 'GAIA, go to sleep' }) },
    'ptt-idle': { status: { turn_taking: 'push_to_talk' } },
    'ptt-held': { status: { turn_taking: 'push_to_talk' }, play: (stage) => stage.hold() },
    'captions-off': { play: (stage, c) => (speaking(stage), c.setCaptions(false)) },
    muted: { play: (_stage, c) => c.toggleMute() },
    'work-sheet': { play: (stage) => (aTurn(stage), stage.feed(event({ type: 'done' }))) },
    'quick-settings': { sheet: 'settings' },
    approval: {
        prompt: true,
        play: (stage) => {
            stage.engine.server({ type: 'final', text: 'Delete the old build logs.' });
            stage.feed(event({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' }));
        },
    },
    'english-only': { status: { speaks: false, language: 'ar', captions: true }, play: (stage) => (aTurn(stage), stage.feed(event({ type: 'done' }))) },
    'error-lemonade_unreachable': fails('lemonade_unreachable'),
    'error-model_missing': {
        status: {
            ready: false,
            error_code: 'model_missing',
            models: [
                { id: 'Moonshine-Tiny-Streaming', purpose: 'transcription', downloaded: false, size_gb: 0.15 },
                { id: 'kokoro-v1', purpose: 'tts', downloaded: false, size_gb: 0.34 },
            ],
        } as Partial<VoiceStatus>,
    },
    'error-mic_denied': { openError: 'mic_denied' },
    'error-mic_missing': { openError: 'mic_missing' },
    'error-mic_busy': { play: ({ engine }) => engine.pause('interruption', 'mic_busy') },
    'error-remote_lemonade': { status: { ready: false, error_code: 'remote_lemonade' } as Partial<VoiceStatus> },
    'error-cloud_model': { status: { ready: false, error_code: 'cloud_model' } as Partial<VoiceStatus> },
    'error-tts_failed': { play: (stage) => (aTurn(stage), stage.engine.server({ type: 'error', code: 'tts_failed', message: 'the PC reported tts_failed' }), stage.feed(event({ type: 'done' }))) },
    'error-asr_failed': fails('asr_failed'),
    'error-session_lost': { openError: 'network' },
    'error-settings_invalid': { readStatusFails: new VoiceReplyInvalidError('status', ['volume', 'chime', 'wake_word']) },
    'error-bad_request': fails('bad_request'),
    'error-needs_paired_pc': { unpaired: true },
};

export const VOICE_SCENE_NAMES = Object.keys(VOICE_SCENES);

const NOW = Date.now();
const PROMPT: GaiaNotification = {
    id: 'c1', type: 'permission_request', agentId: 'gaia', agentName: 'GAIA', title: '', message: '', timestamp: NOW, read: false, dismissed: false,
    priority: 'high', sessionId: 'voice-chat', confirmId: 'c1', timeoutSeconds: 600, tool: 'run_shell_command',
    toolArgs: { command: 'rm -rf ./build/logs', working_directory: '/Users/Shared/projects/gaia' }, summary: 'rm -rf ./build/logs',
};

/** The real loop on the fake engine, with the chat's side played by the scene. */
function sceneLoop(scene: VoiceScene, status: VoiceStatus, t: Translate) {
    const engine = new FakeVoiceNative();
    if (scene.openError) engine.openError = voiceRejection(scene.openError);
    let tap: VoiceTurnTap | null = null;
    const loop = createVoiceLoop({
        engine,
        chatId: 'voice-chat',
        target: scene.unpaired ? null : { pcId: 'gallery-pc', url: 'wss://192.168.1.20:4443/api/voice/session' },
        host: {
            sendTurn: (_text, next) => {
                tap = next;
                return true;
            },
            stopTurn: () => undefined,
            answerPermission: () => true,
        },
        readStatus: async () => {
            if (scene.readStatusFails) throw scene.readStatusFails;
            return status;
        },
        readSettings: async () => ({ ...SETTINGS, turn_taking: status.turn_taking }) as VoiceSettings,
        saveSettings: async (change) => ({ ...SETTINGS, ...change }) as VoiceSettings,
        downloadModel: async () => undefined,
        t,
        buildStep: (e, ref) => agentEventToStep(e, ref, t),
        keepAwake: () => undefined,
        haptic: () => undefined,
        announce: () => undefined,
        onNetworkFailure: () => undefined,
        onRevoked: () => undefined,
        standbyPauseMs: scene.standbyPauseMs,
    });
    const feed = (...events: StreamEvent[]) => {
        for (const e of events) if (tap) feedTap(tap, e);
    };
    return { engine, loop: { ...loop, feed } };
}

function VoiceSceneView({ name, scene }: { name: string; scene: VoiceScene }) {
    const t = useT();
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [status] = useState(() => ({ ...STATUS, ...scene.status }) as VoiceStatus);
    const [client] = useState(() =>
        createFakeClient({ speechSettings: SPEECH as never, voiceSettings: { ...SETTINGS, turn_taking: status.turn_taking } as VoiceSettings, voiceStatus: status }),
    );
    const [{ engine, loop }] = useState(() => sceneLoop(scene, status, t));

    useEffect(() => {
        loop.start();
        const timer = setTimeout(() => {
            if (scene.noReady || scene.openError || !engine.opened.length) return;
            engine.server({ type: 'ready', speech: status.speaks });
            scene.play?.({ engine, feed: loop.feed, hold: loop.holdStart }, loop);
        }, 50);
        return () => {
            clearTimeout(timer);
            loop.close();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const actions = useMemo(() => ({ ...loop, openSettings: () => undefined, pair: () => undefined, useLocal: () => undefined }), [loop]);
    const prompt = scene.prompt ? <PermissionPrompt prompt={PROMPT} onAnswer={() => undefined} /> : null;
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    {/* The sheets render under this scene's fake PC, not the app's. */}
                    <SheetScope>
                        <VoiceScreen key={name} actions={actions} prompt={prompt} onBackToChat={() => undefined} onClose={() => undefined} initialSheet={scene.sheet} />
                    </SheetScope>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

const SPOKEN_ANSWER: Message = {
    id: 42, session_id: 'voice-chat', role: 'assistant', created_at: new Date(NOW).toISOString(),
    content: `<spoken>${SPOKEN}</spoken>\n\n${DETAIL}`,
} as Message;

/** A stored voice answer in the chat: its spoken summary as its own lead paragraph, without the tags. */
function SpokenLeadView() {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => createFakeClient({ speechSettings: SPEECH as never }));
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    <Screen scroll>
                        <AssistantBubble message={SPOKEN_ANSWER} />
                    </Screen>
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

export function VoiceGallery({ state, fallback }: { state: string; fallback: (names: string[]) => ReactNode }) {
    if (state === 'spoken-lead') return <SpokenLeadView />;
    const scene = VOICE_SCENES[state];
    if (!scene) return <UIProvider>{fallback([...VOICE_SCENE_NAMES, 'spoken-lead'])}</UIProvider>;
    return <VoiceSceneView name={state} scene={scene} />;
}
