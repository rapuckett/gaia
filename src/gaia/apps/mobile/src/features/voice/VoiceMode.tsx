// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, Linking } from 'react-native';

import { agentEventToStep } from '@webui/utils/streamSteps.core';

import { fetchVoiceSettings, fetchVoiceStatus, queryKeys, saveVoiceSettings, useGaiaClient } from '@/data';
import { sendTurn, stopTurn } from '@/data/chatStream';
import { useLocaleCode, useT } from '@/i18n/useT';
import { notifyNetworkFailure } from '@/platform/pinnedFetch';
import { useChatStreamStore } from '@/state/chatStreams';
import { useConnectionStore, type ConnectionConfig } from '@/state/connection';

import { ChatPrompts } from '../chat/ChatPrompts';
import { PermissionPrompt } from '../chat/permission/PermissionPrompt';
import { usePermissionPrompt } from '../chat/permission/usePermissionPrompt';
import { createVoiceLoop, feedTap, type VoiceHost } from './voiceLoop';
import type { GaiaVoiceNative } from './voiceNative';
import { VoiceScreen } from './VoiceScreen';

/** `useMicAccess`'s shape: the explainer, the system prompt and the denied card, in that order. */
export type MicOutcome = 'granted' | 'dismissed' | 'denied' | 'blocked';
export interface MicGate {
    ask(): Promise<MicOutcome>;
    /** The explainer or the denied card, shown in place of voice mode, or null. */
    element: ReactNode;
}
export type UseMicGate = (options: { onGranted?: () => void }) => MicGate;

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
    useMic: UseMicGate;
    onClose(): void;
    /** Close, and put the cursor in the message box. */
    onBackToChat(): void;
    /** How to pair. */
    onPair(): void;
}

/** Voice mode over its chat: the mic gate first, then the loop on the native engine, drawn by VoiceScreen. */
export function VoiceMode({ chatId, engine, useMic, onClose, onBackToChat, onPair }: VoiceModeProps) {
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
    const mic = useMic({ onGranted: () => setGranted(true) });
    const askRef = useRef(mic.ask);
    askRef.current = mic.ask;
    const settingsTrip = useRef(false);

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
        let cancelled = false;
        askRef.current().then(
            (outcome) => {
                if (cancelled) return;
                if (outcome === 'granted') setGranted(true);
                else if (outcome !== 'blocked') onClose();
            },
            (err: unknown) => {
                console.warn("[voice] couldn't ask for the microphone", err);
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

    // Back from this app's Settings page: look once, and go on only if the mic is on now.
    useEffect(() => {
        const sub = AppState.addEventListener('change', (state) => {
            if (state !== 'active' || !settingsTrip.current) return;
            settingsTrip.current = false;
            askRef.current().then(
                (outcome) => {
                    if (outcome === 'granted') loop.retry();
                },
                (err: unknown) => console.warn("[voice] couldn't check the microphone permission", err),
            );
        });
        return () => sub.remove();
    }, [loop]);

    const actions = useMemo(
        () => ({
            ...loop,
            openSettings: () => {
                settingsTrip.current = true;
                Linking.openSettings().catch((err: unknown) => console.warn("[voice] couldn't open this app's Settings page", err));
            },
            pair: onPair,
        }),
        [loop, onPair],
    );

    if (mic.element) return <>{mic.element}</>;

    const prompt = permission ? (
        <PermissionPrompt {...permission} />
    ) : question && !question.sensitive ? (
        <ChatPrompts sessionId={chatId} question={question} />
    ) : null;

    return <VoiceScreen actions={actions} prompt={prompt} onBackToChat={onBackToChat} onClose={onClose} />;
}
