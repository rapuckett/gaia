// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Modal, Platform } from 'react-native';

import { openSettings } from '@/features/settings/openSettings';
import { setAppActivity } from '@/state/appActivity';
import { SheetScope } from '@/ui';

import { voiceEngine } from './engine';
import type { GaiaVoiceNative } from './voiceNative';
import { VoiceMode } from './VoiceMode';

export interface VoiceModalProps {
    chatId: string;
    open: boolean;
    onClose: () => void;
    /** The message box, focused once voice mode has closed. */
    composer?: { current: { focus(): void } | null };
    engine?: GaiaVoiceNative | null;
}

/** Voice mode as a full-screen modal over its chat; nothing while this build has no voice engine. */
export function VoiceModal({ chatId, open, onClose, composer, engine = voiceEngine }: VoiceModalProps) {
    const backStepRef = useRef<(() => boolean) | null>(null);
    const closing = useRef(false);
    const showing = open && !!engine;
    useEffect(() => {
        setAppActivity({ voiceOpen: showing });
    }, [showing]);
    useEffect(() => () => setAppActivity({ voiceOpen: false }), []);
    if (!engine) return null;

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
            statusBarTranslucent
            // Android back: an open sheet first, then voice mode.
            onRequestClose={() => {
                if (!backStepRef.current?.()) close();
            }}
            onDismiss={focusComposer}
        >
            {/* Its sheets draw over voice mode, not behind the modal. */}
            <SheetScope>
                {open ? (
                    <VoiceMode
                        chatId={chatId}
                        engine={engine}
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
            </SheetScope>
        </Modal>
    );
}

/** Whether this build can open voice mode. */
export const voiceModeAvailable = voiceEngine !== null;
