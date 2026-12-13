// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { agentEventToStep } from '@webui/utils/streamSteps.core';

import { fetchVoiceSettings, fetchVoiceStatus, queryKeys, saveVoiceSettings, useChangeRunMode, useGaiaClient } from '@/data';
import { sendTurn, stopTurn } from '@/data/chatStream';
import { useLocaleCode, useT } from '@/i18n/useT';
import { notifyNetworkFailure } from '@/platform/pinnedFetch';
import { useChatStreamStore } from '@/state/chatStreams';
import { useConnectionStore, type ConnectionConfig } from '@/state/connection';

import { ChatPrompts } from '../chat/ChatPrompts';
import { PermissionPrompt } from '../chat/permission/PermissionPrompt';
import { usePermissionPrompt } from '../chat/permission/usePermissionPrompt';
import { VoiceUnavailable } from './SpeechUnavailable';
import { useMicAccess, type MicAccess } from './useMicAccess';
import { useSpeechGate } from './useSpeechGate';
import { createVoiceLoop, feedTap, type VoiceHost } from './voiceLoop';
import type { GaiaVoiceNative } from './voiceNative';
import { VoiceNoTarget, useOfflineChoice } from './VoiceNoTarget';
import { VoiceScreen } from './VoiceScreen';


const AWAKE_TAG = 'gaia-voice';

/** Where the phone opens a voice session: only a paired PC, over its pinned TLS. */
export function voiceTarget(connection: ConnectionConfig | null): { pcId: string; url: string } | null {
    if (!connection?.pinned || !connection.pcId) return null;
    const url = new URL('/api/voice/session', connection.baseUrl);
    if (url.protocol !== 'https:') return null;
    url.protocol = 'wss:';
    return { pcId: connection.pcId, url: url.toString() };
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

export interface VoiceModeProps {
    chatId: string;
    engine: GaiaVoiceNative;
    /** The microphone gate: the explainer, the system prompt, or the denied card first. */
    useMic?: () => MicAccess;
    onClose(): void;
    /** Close, and put the cursor in the message box. */
    onBackToChat(): void;
    /** How to pair. */
    onPair(): void;
    /** The offline chat, for voice mode with no PC to talk to. */
    onOpenOffline?(): void;
    /** Settings › Voice, from the can't-hear-on-this-phone screen. */
    onVoiceSettings?(): void;
    /** Set to the screen's own back step: it closes an open sheet and says so. */
    backStepRef?: { current: (() => boolean) | null };
}

/** Voice mode over its chat: the mic gate first, then the loop on the native engine, drawn by VoiceScreen. */
export function VoiceMode({ chatId, engine, useMic = useMicAccess, onClose, onBackToChat, onPair, onOpenOffline = onClose, onVoiceSettings = onClose, backStepRef }: VoiceModeProps) {
    const t = useT();
    const lang = useLocaleCode();
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const connection = useConnectionStore((s) => s.connection);
    const permission = usePermissionPrompt(chatId);
    const permissionRef = useRef(permission);
    permissionRef.current = permission;
    const question = useChatStreamStore((s) => s.turns[chatId]?.pendingQuestion ?? null);
    const chatStatus = useChatStreamStore((s) => s.turns[chatId]?.status ?? 'idle');
    const [granted, setGranted] = useState(false);
    const mic = useMic();
    const askRef = useRef(mic.ask);
    askRef.current = mic.ask;
    const runMode = useChangeRunMode();
    const hasTarget = voiceTarget(connection) !== null;
    const offline = useOfflineChoice();
    const speechGate = useSpeechGate('voiceMode');

    const loop = useMemo(() => {
        const host: VoiceHost = {
            sendTurn(text, tap) {
                if (!client) return false;
                let ended = false;
                const deps = { client, queryClient };
                const sent = sendTurn(deps, chatId, text, {
                    replyStyle: 'voice',
                    tap: (event) => {
                        if (event.type === 'done' || event.type === 'error') ended = true;
                        feedTap(tap, event);
                    },
                });
                if (!sent) return false;
                // A stream that fails outright never sends done or error; the turn still has to end here.
                const unwatch = useChatStreamStore.subscribe((s) => {
                    if ((s.turns[chatId]?.status ?? 'idle') !== 'idle') return;
                    unwatch();
                    queueMicrotask(() => {
                        if (ended) return;
                        ended = true;
                        tap.error();
                    });
                });
                return true;
            },
            stopTurn() {
                if (client) stopTurn({ client, queryClient }, chatId);
            },
            answerPermission(allow) {
                const open = permissionRef.current;
                if (!open) return false;
                open.onAnswer(allow ? 'once' : 'deny');
                return true;
            },
        };
        return createVoiceLoop({
            engine,
            host,
            chatId,
            target: voiceTarget(connection),
            readStatus: () => (client ? fetchVoiceStatus(queryClient, client, lang) : Promise.reject(new Error('Not connected to a PC'))),
            readSettings: () => (client ? fetchVoiceSettings(queryClient, client) : Promise.reject(new Error('Not connected to a PC'))),
            saveSettings: (change) => saveVoiceSettings(queryClient, client, change),
            downloadModel: async (model) => {
                if (!client) throw new Error('Not connected to a PC');
                await client.downloadVoiceModel(model);
                await queryClient.invalidateQueries({ queryKey: queryKeys.voice });
            },
            t,
            buildStep: (event, ref) => agentEventToStep(event, ref, t),
            keepAwake,
            haptic,
            announce: (text) => AccessibilityInfo.announceForAccessibility(text),
            onNetworkFailure: notifyNetworkFailure,
            // The pinned status read reports a device the PC no longer knows through the app's own device-gone flow.
            onRevoked: () => {
                if (client) fetchVoiceStatus(queryClient, client, lang).catch((err: unknown) => console.warn('[voice] the PC removed this phone', err));
            },
        });
        // One loop per open; a new connection or language starts voice mode over.
    }, [engine, chatId, client, queryClient, connection, lang, t]);

    useEffect(() => () => loop.close(), [loop]);

    useEffect(() => {
        // With nothing to talk to, the card says so before any microphone prompt.
        if (!hasTarget) return;
        let cancelled = false;
        const ask = () =>
            askRef.current().then(
                (outcome) => {
                    if (cancelled) return;
                    if (outcome === 'granted') setGranted(true);
                    else onClose();
                },
                (err: unknown) => {
                    console.warn("[voice] couldn't ask for the microphone", err);
                    if (!cancelled) onClose();
                },
            );
        if (!speechGate.active) void ask();
        else
            speechGate.check().then(
                (can) => {
                    if (can && !cancelled) void ask();
                },
                (err: unknown) => {
                    console.warn("[voice] couldn't ask the phone whether it can recognize speech", err);
                    if (!cancelled) onClose();
                },
            );
        return () => {
            cancelled = true;
        };
        // Once per open, as the tap that opened it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (granted) loop.start();
    }, [granted, loop]);

    // A typed turn ended: what was said meanwhile goes now.
    useEffect(() => {
        if (chatStatus === 'idle') loop.chatIdle();
    }, [chatStatus, loop]);

    const actions = useMemo(
        () => ({
            ...loop,
            // The mic gate shows its own denied card, which re-checks on return from Settings.
            openSettings: () => {
                askRef.current().then(
                    (outcome) => {
                        if (outcome === 'granted') loop.retry();
                    },
                    (err: unknown) => console.warn("[voice] couldn't ask for the microphone", err),
                );
            },
            pair: onPair,
            useLocal: () => runMode.mutate({ mode: 'local', kind: 'select' }, { onSuccess: () => loop.retry() }),
        }),
        // runMode.mutate is stable.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [loop, onPair],
    );

    if (!hasTarget) return <VoiceNoTarget offline={offline} onPair={onPair} onUseOffline={onOpenOffline} onOpenOffline={onOpenOffline} onClose={onClose} />;
    if (speechGate.blocked) return <VoiceUnavailable message={speechGate.blocked.message} language={speechGate.blocked.language} onVoiceSettings={onVoiceSettings} onClose={onClose} />;
    if (mic.element) return <>{mic.element}</>;

    const prompt = permission ? (
        <PermissionPrompt {...permission} />
    ) : question && !question.sensitive ? (
        <ChatPrompts sessionId={chatId} question={question} />
    ) : null;

    return (
        <VoiceScreen
            actions={actions}
            prompt={prompt}
            localSwitch={{ busy: runMode.isPending, error: runMode.error }}
            onBackToChat={onBackToChat}
            onClose={onClose}
            backStepRef={backStepRef}
        />
    );
}
