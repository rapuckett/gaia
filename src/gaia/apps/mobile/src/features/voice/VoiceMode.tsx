// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';

import { cutNoteKey } from '@webui/utils/permissionPrompts.core';
import { agentEventToStep } from '@webui/utils/streamSteps.core';

import type { StreamEvent } from '@/api/client.types';
import { isBusyRefusal } from '@/api/errors';
import { fetchVoiceSettings, saveVoiceSettings, useGaiaClient, useSpeechSettings } from '@/data';
import { sendTurn, stopTurn } from '@/data/chatStream';
import { stopPcAudio } from '@/features/audio/playPcAudio';
import { useReadAloudStore } from '@/features/audio/readAloudStore';
import { markVoiced, stopTalkBack } from '@/features/audio/talkBack';
import { queueNotSent, queueUnsent, returnToDraft } from '@/features/composer/composerQueue';
import { useOfflineStore } from '@/features/offline/offlineStore';
import { useT } from '@/i18n/useT';
import { whileSystemQuestion } from '@/platform/systemPanels';
import { useScreenReader } from '@/platform/useScreenReader';
import { readTurn, useChatStreamStore } from '@/state/chatStreams';
import { useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore, type ConnectionConfig } from '@/state/connection';
import { useInDemo } from '@/state/demo';
import { useVoiceStore } from '@/state/voice';

import { chatErrorInfo } from '../chat/chatErrors';
import { PermissionPrompt } from '../chat/permission/PermissionPrompt';
import { usePermissionPrompt } from '../chat/permission/usePermissionPrompt';
import { speechMessage } from './speechMessage';
import { VoiceStartFailed, VoiceStarting, VoiceUnavailable } from './SpeechUnavailable';
import { useSpeech } from './speech';
import type { GaiaSpeech, SpeechUnavailable } from './speechTypes';
import { useMicAccess, type MicAccess } from './useMicAccess';
import { useSpeechGate } from './useSpeechGate';
import { createVoiceLoop, feedTap, type VoiceHost } from './voiceLoop';
import { timedStep, VoiceNotInBuild, voiceStep } from './voiceSteps';
import { VoiceNoTarget, useOfflineChoice } from './VoiceNoTarget';
import { useVoicePrefs } from './voicePrefs';
import { VoiceQuestion } from './VoiceQuestion';
import { VoiceScreen, type PromptRoom } from './VoiceScreen';

const AWAKE_TAG = 'gaia-voice';

/** Who voice mode talks to: the paired PC's chat, or the offline engine on this phone. */
export type VoiceTarget = 'pc' | 'offline';

/** A paired PC over its pinned connection; anything else has no PC chat for voice mode. */
export function pairedPc(connection: ConnectionConfig | null): boolean {
    return !!connection?.pinned && !!connection.pcId;
}

function haptic(): void {
    // Loaded on use: the web build of expo-haptics reads window.matchMedia as it loads.
    import('expo-haptics')
        .then((Haptics) => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light))
        .catch((err: unknown) => console.warn('[voice] could not play the haptic', err));
}

function keepAwake(on: boolean): void {
    if (on) activateKeepAwakeAsync(AWAKE_TAG).catch((err: unknown) => console.warn('[voice] could not keep the screen awake', err));
    else deactivateKeepAwake(AWAKE_TAG).catch((err: unknown) => console.warn('[voice] could not release the screen lock', err));
}

const chunk = (content: string) => ({ type: 'chunk', content }) as StreamEvent;

/** Voice turns on the offline engine: its plain reply is read aloud whole, as the spoken block a PC reply opens with. */
export function offlineHost(): VoiceHost {
    return {
        sendTurn(text, tap) {
            const store = useOfflineStore.getState();
            if (store.phase !== 'ready') return false;
            const at = store.messages.length + 1;
            let fed = 0;
            const feed = () => {
                const reply = useOfflineStore.getState().messages[at];
                if (!reply || reply.text.length <= fed) return;
                tap.chunk(chunk(reply.text.slice(fed)));
                fed = reply.text.length;
            };
            tap.chunk(chunk('<spoken>'));
            const unwatch = useOfflineStore.subscribe(feed);
            void store.send(text).then(() => {
                unwatch();
                feed();
                const reply = useOfflineStore.getState().messages[at];
                if (!reply || reply.failed) {
                    tap.error();
                    return;
                }
                tap.chunk(chunk('</spoken>'));
                tap.done({ type: 'done', cancelled: reply.stopped === true } as StreamEvent);
            });
            return true;
        },
        running: () => useOfflineStore.getState().phase === 'replying',
        stopTurn() {
            useOfflineStore.getState().stop();
        },
        // The offline engine runs no tools, so it never asks.
        answerPermission: () => false,
        allowable: () => null,
        screenReader: () => false,
        notAllowed: () => false,
    };
}

export interface VoiceModeProps {
    chatId: string;
    /** The microphone gate: the explainer, the system prompt, or the denied card first. */
    useMic?: () => MicAccess;
    onClose(): void;
    /** Close, and put the cursor in the message box. */
    onBackToChat(): void;
    /** How to pair. */
    onPair(): void;
    /** The offline chat's screen, for its Model card while the model isn't ready. */
    onOpenOffline?(): void;
    /** Settings › Voice, from the can't-hear-on-this-phone screen. */
    onVoiceSettings?(): void;
    /** Set to the screen's own back step: it closes an open sheet and says so. */
    backStepRef?: { current: (() => boolean) | null };
}

/**
 * Voice mode over its chat, on the phone's own speech: the target first (a paired PC, or offline chat behind the developer
 * switch), then whether the phone can recognize speech, then the mic gate, then the loop, drawn by VoiceScreen.
 */
export function VoiceMode({ chatId, useMic = useMicAccess, onClose, onBackToChat, onPair, onOpenOffline = onClose, onVoiceSettings = onClose, backStepRef }: VoiceModeProps) {
    const { speech } = useSpeech();
    const paired = pairedPc(useConnectionStore((s) => s.connection));
    // The demo's own client answers in place of a PC.
    const demo = useInDemo();
    const offline = useOfflineChoice();
    const [offlineChosen, setOfflineChosen] = useState(false);
    const target: VoiceTarget | null = paired || demo ? 'pc' : offlineChosen && offline === 'ready' ? 'offline' : null;
    if (!speech) return <VoiceStartFailed error={new VoiceNotInBuild()} onRetry={onClose} onClose={onClose} />;
    if (!target) return <VoiceNoTarget offline={offline} onPair={onPair} onUseOffline={() => setOfflineChosen(true)} onOpenOffline={onOpenOffline} onClose={onClose} />;
    return (
        <VoiceSession
            key={target}
            speech={speech}
            target={target}
            chatId={chatId}
            useMic={useMic}
            onClose={onClose}
            onBackToChat={onBackToChat}
            onVoiceSettings={onVoiceSettings}
            backStepRef={backStepRef}
        />
    );
}

interface SessionProps extends Pick<VoiceModeProps, 'chatId' | 'onClose' | 'onBackToChat' | 'backStepRef'> {
    speech: GaiaSpeech;
    target: VoiceTarget;
    useMic: () => MicAccess;
    onVoiceSettings(): void;
}

function VoiceSession({ speech, target, chatId, useMic, onClose, onBackToChat, onVoiceSettings, backStepRef }: SessionProps) {
    const speechGate = useSpeechGate('voiceMode');
    const mic = useMic();
    const askRef = useRef(mic.ask);
    useEffect(() => {
        askRef.current = mic.ask;
    });
    const [tag, setTag] = useState<string | null>(null);
    const [failure, setFailure] = useState<unknown>(null);
    const [attempt, setAttempt] = useState(0);
    // The denied card re-checks on its own on return from Settings.
    const openSettings = useCallback(() => {
        askRef.current().catch((err: unknown) => console.warn("[voice] couldn't ask for the microphone", err));
    }, []);

    useEffect(() => {
        let cancelled = false;
        voiceStep('voiceMode.open', 'start', { target, attempt });
        // The phone must hear on its own before the microphone is asked for; nothing falls back to the PC.
        speechGate
            .check()
            .then(async (checked) => {
                // No tag: the gate is showing why.
                if (!checked || cancelled) return;
                const outcome = await askRef.current();
                voiceStep('voiceMode.open', 'mic', { outcome });
                if (cancelled) return;
                if (outcome === 'dismissed') {
                    onClose();
                    return;
                }
                if (outcome === 'denied') {
                    speechGate.report({ reason: 'no_permission', which: 'microphone' });
                    return;
                }
                // The speech prompt waits on the person, so it's answered before the loop's first listen.
                const permission = await timedStep('requestPermissions', whileSystemQuestion(() => speech.requestPermissions()));
                if (cancelled) return;
                if (!permission.ok) {
                    const { ok: _ok, ...refused } = permission;
                    speechGate.report(refused as SpeechUnavailable);
                    return;
                }
                voiceStep('voiceMode.open', 'ready', { tag: checked });
                setTag(checked);
            })
            .catch((err: unknown) => {
                voiceStep('voiceMode.open', 'failed', { error: err instanceof Error ? err.name : typeof err });
                if (!cancelled) setFailure(err);
            });
        return () => {
            cancelled = true;
        };
        // Once per open, as the tap that opened it, and again on Try again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attempt]);

    if (speechGate.blocked) return <VoiceUnavailable message={speechGate.blocked.message} language={speechGate.blocked.language} onVoiceSettings={onVoiceSettings} onClose={onClose} />;
    if (failure) {
        const retry = () => {
            setFailure(null);
            setAttempt((n) => n + 1);
        };
        return <VoiceStartFailed error={failure} onRetry={retry} onClose={onClose} />;
    }
    if (mic.element) return <>{mic.element}</>;
    if (!tag) return <VoiceStarting />;
    return (
        <VoiceRunning
            speech={speech}
            target={target}
            tag={tag}
            chatId={chatId}
            openSettings={openSettings}
            onClose={onClose}
            onBackToChat={onBackToChat}
            onVoiceSettings={onVoiceSettings}
            backStepRef={backStepRef}
        />
    );
}

interface RunningProps extends Pick<SessionProps, 'speech' | 'target' | 'chatId' | 'onClose' | 'onBackToChat' | 'onVoiceSettings' | 'backStepRef'> {
    tag: string;
    openSettings(): void;
}

function VoiceRunning({ speech, target, tag, chatId, openSettings, onClose, onBackToChat, onVoiceSettings, backStepRef }: RunningProps) {
    const t = useT();
    const { os } = useSpeech();
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const permission = usePermissionPrompt(chatId);
    const permissionRef = useRef(permission);
    useEffect(() => {
        permissionRef.current = permission;
    });
    const allowableRef = useRef<(() => string | null) | null>(null);
    const rearmRef = useRef<(() => void) | null>(null);
    // What hides the card: a sheet of voice mode's own, or another app or a system alert over this one.
    const covers = useRef({ sheet: false, consent: false, away: false });
    const cover = useCallback((by: 'sheet' | 'consent' | 'away', on: boolean) => {
        const was = covers.current[by];
        covers.current[by] = on;
        if (was && !on) rearmRef.current?.();
    }, []);
    const onSheet = useCallback((open: boolean) => cover('sheet', open), [cover]);
    // Taken as running until the phone says otherwise.
    const reader = useScreenReader(true);
    const screenReader = useRef(reader);
    useEffect(() => {
        screenReader.current = reader;
    }, [reader]);
    const question = useChatStreamStore((s) => s.turns[chatId]?.pendingQuestion ?? null);
    const chatStatus = useChatStreamStore((s) => s.turns[chatId]?.status ?? 'idle');
    const offlinePhase = useOfflineStore((s) => s.phase);
    const voiceId = useVoicePrefs((s) => s.voiceId);
    const speed = useSpeechSettings().data?.speed;
    // Read at each sentence: a new voice or speed applies from the next one, without starting voice mode over.
    const voiceRef = useRef({ voiceId, rate: speed ? speed / 100 : 1 });
    useEffect(() => {
        voiceRef.current = { voiceId, rate: speed ? speed / 100 : 1 };
    });
    const failure = useVoiceStore((s) => s.error);

    const loop = useMemo(() => {
        let declined = false;
        const pcHost: VoiceHost = {
            sendTurn(text, tap) {
                if (!client) return false;
                declined = false;
                let ended = false;
                const deps = { client, queryClient };
                const sent = sendTurn(deps, chatId, text, {
                    replyStyle: 'voice',
                    // Voice mode has said it failed, so none goes out by itself.
                    keep: (unsent, error) => (isBusyRefusal(error) ? queueNotSent(chatId, unsent) : queueUnsent(chatId, unsent, error)),
                    onDeclined: (unsent) => {
                        declined = true;
                        returnToDraft(chatId, unsent);
                    },
                    tap: (event) => {
                        if (event.type === 'done' || event.type === 'error') ended = true;
                        const { pendingPermission, pendingQuestion } = readTurn(chatId);
                        // Another request's end: the one on screen still waits.
                        if (event.type === 'permission_resolved' && (pendingPermission || pendingQuestion)) return;
                        feedTap(tap, event, t);
                    },
                });
                if (!sent) return false;
                markVoiced(chatId);
                // A stream that fails outright never sends done or error; the turn still has to end here.
                const unwatch = useChatStreamStore.subscribe((s) => {
                    if ((s.turns[chatId]?.status ?? 'idle') !== 'idle') return;
                    unwatch();
                    queueMicrotask(() => {
                        if (ended) return;
                        ended = true;
                        const error = useChatStreamStore.getState().turns[chatId]?.error;
                        tap.error(error ? chatErrorInfo(error, t).text : undefined);
                    });
                });
                return true;
            },
            failedAs: () => (declined ? 'mobileApp.cloudConsent.voiceNotSent' : null),
            running: () => readTurn(chatId).status !== 'idle',
            stopTurn() {
                if (client) stopTurn({ client, queryClient }, chatId);
            },
            answerPermission(allow, settled) {
                const open = permissionRef.current;
                if (!open) return false;
                open.onAnswer(allow ? 'once' : 'deny', settled);
                return true;
            },
            allowable: () => (covers.current.sheet || covers.current.consent || covers.current.away ? null : (allowableRef.current?.() ?? null)),
            notAllowed: () => {
                if (!permissionRef.current) return false;
                const cut = cutNoteKey(permissionRef.current.prompt);
                // The card names the variable; out loud, the general reason is enough.
                if (cut === 'prompt.scriptVariable') return 'prompt.scriptUnsure';
                return cut && cut !== 'prompt.cutShort' ? cut : cut ? 'mobileApp.voice.tooLong' : 'mobileApp.voice.notYet';
            },
            screenReader: () => screenReader.current,
        };
        const onPc = target === 'pc' && client;
        return createVoiceLoop({
            speech,
            host: target === 'pc' ? pcHost : offlineHost(),
            chatId: target === 'pc' ? chatId : 'offline',
            tag,
            voice: () => voiceRef.current,
            offline: target === 'offline',
            readSettings: onPc ? () => fetchVoiceSettings(queryClient, client) : null,
            saveSettings: onPc ? (change) => saveVoiceSettings(queryClient, client, change) : null,
            t,
            buildStep: (event, ref) => agentEventToStep(event, ref, t),
            keepAwake,
            haptic,
            announce: (text) => AccessibilityInfo.announceForAccessibility(text),
        });
        // One loop per open; a new connection or language starts voice mode over.
    }, [speech, target, tag, chatId, client, queryClient, t]);

    useEffect(() => {
        // The microphone would hear anything else that plays.
        useReadAloudStore.getState().stop();
        stopTalkBack();
        stopPcAudio();
        if (target === 'offline' && useOfflineStore.getState().phase === 'closed') void useOfflineStore.getState().load();
        loop.start();
        return () => loop.close();
    }, [loop, target]);

    // The cloud question is answered by a tap: nothing said meanwhile may be sent or taken for an answer.
    const consentOpen = useCloudConsentPrompt((s) => s.asks.length > 0);
    useEffect(() => {
        cover('consent', consentOpen);
        loop.hold(consentOpen);
    }, [consentOpen, loop, cover]);

    const [expiredId, setExpiredId] = useState<string | null>(null);
    const questionOpen = target === 'pc' && !permission && !!question && !question.sensitive && question.request_id !== expiredId;

    // Android's `blur` can't help here: this modal's own window already has the focus it reports on.
    useEffect(() => {
        const sub = AppState.addEventListener('change', (state) => {
            cover('away', state !== 'active');
            if (state === 'background') loop.pauseFor('background');
        });
        return () => sub.remove();
    }, [loop, cover]);

    useEffect(() => {
        if (target === 'offline') {
            return useOfflineStore.subscribe((now, before) => {
                if (before.phase === 'replying' && now.phase !== 'replying') loop.turnEnded(now.messages.at(-1)?.stopped === true);
            });
        }
        return useChatStreamStore.subscribe((now, before) => {
            const turn = now.turns[chatId];
            const was = before.turns[chatId];
            if (!was || was.status === 'idle' || (turn && turn.status !== 'idle')) return;
            // An unsaved reply's turn is dropped as it ends, its stop with it.
            loop.turnEnded(!!(turn?.stopState ?? was.stopState));
        });
    }, [loop, target, chatId]);

    // A typed turn ended, or the offline model finished loading: what was said meanwhile goes now.
    useEffect(() => {
        if (target === 'pc' ? chatStatus === 'idle' : offlinePhase === 'ready') loop.chatIdle();
    }, [target, chatStatus, offlinePhase, loop]);

    const actions = useMemo(() => ({ ...loop, openSettings }), [loop, openSettings]);

    if (failure?.code === 'speech_unavailable') {
        const message = speechMessage({ ok: false, ...failure.unavailable }, 'voiceMode', os);
        if (message) return <VoiceUnavailable message={message} language={message.language} onVoiceSettings={onVoiceSettings} onClose={onClose} />;
    }

    const prompt = permission ? (
        ({ maxHeight, fit }: PromptRoom) => <PermissionPrompt key={permission.prompt.id} {...permission} maxHeight={maxHeight} fit={fit} rearmRef={rearmRef} allowableRef={allowableRef} />
    ) : question && !question.sensitive ? (
        <VoiceQuestion chatId={chatId} question={question} onBackToChat={onBackToChat} onExpired={() => setExpiredId(question.request_id ?? null)} />
    ) : null;

    return <VoiceScreen actions={actions} prompt={target === 'pc' ? prompt : null} questionOpen={questionOpen} onBackToChat={onBackToChat} onClose={onClose} backStepRef={backStepRef} onRelayout={() => rearmRef.current?.()} onSheet={onSheet} />;
}
