// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Modal, Platform } from 'react-native';

import { CloudConsentHost } from '@/features/cloud-consent';
import { openSettings } from '@/features/settings/openSettings';
import { setAppActivity } from '@/state/appActivity';
import { answerConsent, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { SheetScope, useTheme, WindowPane } from '@/ui';

import { phoneSpeech, useSpeech } from './speech';
import { VoiceMode } from './VoiceMode';

export interface VoiceModalProps {
    chatId: string;
    open: boolean;
    onClose: () => void;
    /** The message box, focused once voice mode has closed. */
    composer?: { current: { focus(): void } | null };
}

/** Voice mode as a full-screen modal over its chat; nothing while this build has no phone speech. */
export function VoiceModal({ chatId, open, onClose, composer }: VoiceModalProps) {
    const { speech } = useSpeech();
    const { colors } = useTheme();
    const backStepRef = useRef<(() => boolean) | null>(null);
    const closing = useRef(false);
    const showing = open && !!speech;
    useEffect(() => {
        setAppActivity({ voiceOpen: showing });
    }, [showing]);
    useEffect(() => () => setAppActivity({ voiceOpen: false }), []);
    if (!speech) return null;

    const focusComposer = () => {
        if (!closing.current) return;
        closing.current = false;
        composer?.current?.focus();
    };
    const close = () => {
        closing.current = true;
        onClose();
        // iOS can focus only once the modal has gone (onDismiss); Android has no onDismiss.
        if (Platform.OS !== 'ios') focusComposer();
    };

    return (
        <Modal
            visible={open}
            animationType="slide"
            presentationStyle="fullScreen"
            // What shows while it slides away, its content already gone; React Native's own is white.
            backdropColor={colors.bgPrimary}
            statusBarTranslucent
            // Android back: an open sheet first, then voice mode. The modal takes back before any sheet hears it.
            onRequestClose={() => {
                const ask = useCloudConsentPrompt.getState().asks[0];
                if (ask) {
                    answerConsent(ask.key, false);
                    return;
                }
                if (!backStepRef.current?.()) close();
            }}
            onDismiss={focusComposer}
        >
            {/* Its sheets draw over voice mode, not behind the modal. */}
            <SheetScope>
                <WindowPane>
                    {open ? (
                        <VoiceMode
                            chatId={chatId}
                            onClose={close}
                            onBackToChat={close}
                            backStepRef={backStepRef}
                            onPair={() => {
                                onClose();
                                router.push('/pair');
                            }}
                            onOpenOffline={() => {
                                onClose();
                                router.push('/offline');
                            }}
                            onVoiceSettings={() => {
                                onClose();
                                openSettings('voice');
                            }}
                        />
                    ) : null}
                </WindowPane>
                <CloudConsentHost inVoice />
            </SheetScope>
        </Modal>
    );
}

/** Whether this build can open voice mode: it runs on the phone's own speech. */
export const voiceModeAvailable = phoneSpeech !== null;
