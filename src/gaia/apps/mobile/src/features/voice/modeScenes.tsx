// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import type { GaiaNotification } from '@webui/types/agent';
import { agentEventToStep } from '@webui/utils/streamSteps.core';
import { VoiceReplyInvalidError } from '@webui/utils/voiceReply.core';
import type { VoiceTurnTap } from '@webui/voice/turnTap.core';

import type { Message, StreamEvent, VoiceSettings } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider, type QuestionRequest } from '@/data';
import { useT, type Translate } from '@/i18n/useT';
import type { ConsentAsk } from '@/state/cloudConsentPrompt';
import { useVoiceStore } from '@/state/voice';
import { Screen, SheetScope, UIProvider } from '@/ui';

import { AssistantBubble } from '../chat/messages/AssistantBubble';
import { PermissionPrompt } from '../chat/permission/PermissionPrompt';
import { ConsentSheet } from '../cloud-consent/CloudConsentHost';
import { FakeSpeech } from './fakeSpeech';
import { recognizerStopped, sceneOs } from './sceneText';
import { SpeechOverride } from './speech';
import { createVoiceLoop, feedTap } from './voiceLoop';
import { VoiceQuestion } from './VoiceQuestion';
import { VoiceScreen, type PromptRoom } from './VoiceScreen';

const SPEECH = {
    voice: 'af_heart', speed: 100, auto: false, min_speed: 50, max_speed: 200,
    voices: [{ id: 'af_heart', name: 'Heart', accent: 'american', gender: 'female', quality: 'A' }],
} as const;
const SETTINGS: VoiceSettings = {
    language: null, asr_model: 'auto', turn_taking: 'hands_free', silence_ms: 700, status_updates: true, captions: true, wake_word: true, volume: 80, chime: true,
} as VoiceSettings;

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

/** Plays the phone's speech and the chat for one scene. */
interface Stage {
    speech: FakeSpeech;
    /** Runs the chat's side of a voice turn. */
    feed(...events: StreamEvent[]): void;
}

interface VoiceScene {
    settings?: Partial<VoiceSettings>;
    /** The language listened in; en-US unless set. */
    tag?: string;
    /** Voice mode on the offline engine: no PC settings. */
    offline?: boolean;
    readSettingsFails?: unknown;
    prompt?: boolean | 'long';
    /** GAIA's question, as the stream asks it. */
    question?: QuestionRequest;
    sheet?: 'work' | 'settings';
    /** The cloud question, over voice mode or its open sheet. */
    consent?: boolean;
    /** Five minutes of standby, without waiting five minutes. */
    standbyPauseMs?: number;
    /** Stops at warming: the settings never arrive. */
    noReady?: boolean;
    play?(stage: Stage, controls: { primaryAction(): void; toggleMute(): void; setCaptions(on: boolean): void; holdStart(): void }): void;
}

const event = (e: Record<string, unknown>) => e as unknown as StreamEvent;

function aTurn(stage: Stage): void {
    stage.speech.emitPartial(ASK);
    stage.speech.emitFinal(ASK);
    stage.feed(
        event({ type: 'commentary', content: "Let me look in your Downloads for last week's invoices." }),
        event({ type: 'tool_start', tool: 'search_files', tool_args: { pattern: '/Users/Shared/GAIA demo/Downloads/*invoice*' } }),
        event({ type: 'tool_result', summary: '4 PDFs found', success: true }),
        event({ type: 'tool_start', tool: 'read_file', tool_args: { path: '/Users/Shared/GAIA demo/Downloads/invoice-northwind-1026.pdf' } }),
        event({ type: 'tool_result', summary: '4 totals extracted', success: true }),
        event({ type: 'chunk', content: `<spoken>${SPOKEN}</spoken>\n\n${DETAIL}` }),
    );
}

/** A turn whose answer is being spoken: the first sentence heard, the second still to come. */
function speaking(stage: Stage): void {
    aTurn(stage);
    setTimeout(() => stage.speech.finishSpeaking(), 30);
}

const quietly = (stage: Stage) => {
    stage.speech.holdSpeech = false;
};

/** A turn that stops to ask `question`, once GAIA has said so. */
const asks = (question: QuestionRequest): VoiceScene => ({
    question,
    play: (stage) => {
        quietly(stage);
        stage.speech.emitFinal('Tidy up one of my folders.');
        stage.feed(question);
    },
});
const WHICH_FOLDER = event({
    type: 'needs_input', request_id: 'q1', question: 'Which folder should I tidy?', allow_free_text: true,
    options: [
        { value: 'documents', label: 'Documents', description: '' },
        { value: 'downloads', label: 'Downloads', description: '' },
    ],
}) as QuestionRequest;

export const VOICE_SCENES: Record<string, VoiceScene> = {
    warming: { noReady: true },
    // A long pause, so the one partial isn't taken for a finished request.
    listening: { settings: { silence_ms: 60000 }, play: ({ speech }) => speech.emitPartial("Find last week's invoices in my") },
    thinking: { play: ({ speech }) => (speech.emitPartial(ASK), speech.emitFinal(ASK)) },
    speaking: { play: speaking },
    paused: { play: (stage, c) => (quietly(stage), aTurn(stage), stage.feed(event({ type: 'done' })), setTimeout(c.primaryAction, 30)) },
    standby: { play: (stage) => (quietly(stage), stage.speech.emitFinal('GAIA, go to sleep')) },
    'standby-paused': { standbyPauseMs: 100, play: (stage) => (quietly(stage), stage.speech.emitFinal('GAIA, go to sleep')) },
    'ptt-idle': { settings: { turn_taking: 'push_to_talk' } },
    'ptt-held': { settings: { turn_taking: 'push_to_talk' }, play: (_stage, c) => c.holdStart() },
    'captions-off': { play: (stage, c) => (speaking(stage), c.setCaptions(false)) },
    muted: { play: (_stage, c) => c.toggleMute() },
    'work-sheet': { sheet: 'work', play: (stage) => (quietly(stage), aTurn(stage), stage.feed(event({ type: 'done' }))) },
    'quick-settings': { sheet: 'settings' },
    'cloud-ask': { consent: true, play: ({ speech }) => (speech.emitPartial(ASK), speech.emitFinal(ASK)) },
    'cloud-ask-over-sheet': { consent: true, sheet: 'settings' },
    approval: {
        prompt: true,
        play: (stage) => {
            stage.speech.emitFinal('Delete the old build logs.');
            stage.feed(event({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' }));
        },
    },
    'approval-long': {
        prompt: 'long',
        play: (stage) => {
            stage.speech.emitFinal('Delete the old build logs.');
            stage.feed(event({ type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1' }));
        },
    },
    'question-choices': asks(WHICH_FOLDER),
    'question-typed': asks({ ...WHICH_FOLDER, question: 'What should I name the new folder?', options: [] }),
    // VOX-17: the phone has no offline voice for the language, so answers are captioned.
    'no-voice': { tag: 'es-MX', play: (stage) => (aTurn(stage), stage.feed(event({ type: 'done' }))) },
    offline: { offline: true, play: (stage) => (stage.speech.emitFinal('Tell me a joke.'), stage.feed(event({ type: 'chunk', content: '<spoken>Why did the phone nap? It was low on battery.</spoken>' }))) },
    'error-asr_failed': { play: ({ speech }) => speech.emitListenError({ reason: 'failed', detail: recognizerStopped(sceneOs()) }) },
    'error-tts_failed': { play: (stage) => (aTurn(stage), stage.feed(event({ type: 'done' }))) },
    'error-session_lost': { readSettingsFails: new GaiaNetworkError('https://192.168.1.20:4443/api/voice/settings', new Error('The network connection was lost.')) },
    'error-settings_invalid': { readSettingsFails: new VoiceReplyInvalidError('settings', ['chime', 'wake_word']) },
};

export const VOICE_SCENE_NAMES = Object.keys(VOICE_SCENES);

const CLOUD_ASK: ConsentAsk = { key: 'scene', about: 'chat', place: { where: 'cloud', provider: 'fireworks', name: 'Fireworks AI', model: 'glm-5p2', network: null } };
const NOW = Date.now();
const PROMPT: GaiaNotification = {
    id: 'c1', type: 'permission_request', agentId: 'gaia', agentName: 'GAIA', title: '', message: '', timestamp: NOW, read: false, dismissed: false,
    priority: 'high', sessionId: 'voice-chat', confirmId: 'c1', timeoutSeconds: 600, tool: 'run_shell_command',
    toolArgs: { command: 'rm -rf ./build/logs', working_directory: '/Users/Shared/GAIA demo/projects/gaia' }, summary: 'rm -rf ./build/logs',
};

const LONG_PROMPT: GaiaNotification = { ...PROMPT, alwaysScope: 'bash_execute:cmd:rm', toolArgs: { ...PROMPT.toolArgs, command: Array.from({ length: 12 }, (_, i) => `rm -rf "./build/logs/run-${i + 1}"`).join('\n') } };

/** The phone's speech for a scene: Spanish has no voice here. */
function sceneSpeech(): FakeSpeech {
    const speech = new FakeSpeech();
    speech.holdSpeech = true;
    speech.languageList = [...speech.languageList, { tag: 'es-MX', name: 'Spanish (Mexico)', recognition: { ok: true }, speech: { ok: false, reason: 'no_offline_voice', language: 'es-MX' } }];
    speech.recognition['es-MX'] = { ok: true };
    speech.speech['es-MX'] = { ok: false, reason: 'no_offline_voice', language: 'es-MX' };
    return speech;
}

/** The real loop on the fake speech, with the chat's side played by the scene. */
function sceneLoop(name: string, scene: VoiceScene, t: Translate) {
    const speech = sceneSpeech();
    let tap: VoiceTurnTap | null = null;
    const loop = createVoiceLoop({
        speech,
        chatId: 'voice-chat',
        tag: scene.tag ?? 'en-US',
        // tts_failed: the chosen voice was removed from the phone.
        voice: () => ({ voiceId: name === 'error-tts_failed' ? 'gallery.gone' : null, rate: 1 }),
        offline: scene.offline,
        host: {
            sendTurn: (_text, next) => {
                tap = next;
                return true;
            },
            running: () => false,
            stopTurn: () => undefined,
            answerPermission: (_allow, settled) => {
                settled(null);
                return true;
            },
            allowable: () => 'c1',
            screenReader: () => false,
        notAllowed: () => 'mobileApp.voice.notYet',
        },
        readSettings: scene.offline
            ? null
            : async () => {
                  if (scene.noReady) return new Promise<VoiceSettings>(() => undefined);
                  if (scene.readSettingsFails) throw scene.readSettingsFails;
                  return { ...SETTINGS, ...scene.settings } as VoiceSettings;
              },
        saveSettings: scene.offline ? null : async (change) => ({ ...SETTINGS, ...scene.settings, ...change }) as VoiceSettings,
        t,
        buildStep: (e, ref) => agentEventToStep(e, ref, t),
        keepAwake: () => undefined,
        haptic: () => undefined,
        announce: () => undefined,
        standbyPauseMs: scene.standbyPauseMs,
    });
    const feed = (...events: StreamEvent[]) => {
        for (const e of events) if (tap) feedTap(tap, e, t);
    };
    return { speech, loop: { ...loop, feed } };
}

function VoiceSceneView({ name, scene }: { name: string; scene: VoiceScene }) {
    const t = useT();
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => createFakeClient({ speechSettings: SPEECH as never, voiceSettings: { ...SETTINGS, ...scene.settings } as VoiceSettings }));
    const [{ speech, loop }] = useState(() => sceneLoop(name, scene, t));

    useEffect(() => {
        loop.start();
        const timer = setTimeout(() => {
            if (scene.noReady || useVoiceStore.getState().error) return;
            scene.play?.({ speech, feed: loop.feed }, loop);
        }, 50);
        return () => {
            clearTimeout(timer);
            loop.close();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const actions = useMemo(() => ({ ...loop, openSettings: () => undefined }), [loop]);
    const asked = scene.prompt === 'long' ? LONG_PROMPT : PROMPT;
    const prompt = scene.prompt ? ({ maxHeight, fit }: PromptRoom) => <PermissionPrompt key={asked.id} prompt={asked} maxHeight={maxHeight} fit={fit} onAnswer={() => undefined} /> : scene.question ? <VoiceQuestion chatId="voice-chat" question={scene.question} onBackToChat={() => undefined} /> : null;
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SpeechOverride.Provider value={{ speech, os: sceneOs() }}>
                    <UIProvider>
                        {/* The sheets render under this scene's fake PC, not the app's. */}
                        <SheetScope>
                            <VoiceScreen key={name} actions={actions} prompt={prompt} questionOpen={!!scene.question} onBackToChat={() => undefined} onClose={() => undefined} initialSheet={scene.sheet} />
                            {scene.consent ? <ConsentSheet ask={CLOUD_ASK} onAnswer={() => undefined} /> : null}
                        </SheetScope>
                    </UIProvider>
                </SpeechOverride.Provider>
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
