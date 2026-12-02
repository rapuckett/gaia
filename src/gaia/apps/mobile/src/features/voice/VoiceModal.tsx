// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { router } from 'expo-router';
import { Modal } from 'react-native';

import { SheetScope } from '@/ui';

import { voiceEngine } from './engine';
import { VoiceMode } from './VoiceMode';

/** Voice mode as a full-screen modal over its chat; nothing while this build has no voice engine. */
export function VoiceModal({ chatId, open, onClose }: { chatId: string; open: boolean; onClose: () => void }) {
    if (!voiceEngine) return null;
    return (
        <Modal visible={open} animationType="slide" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={onClose}>
            {/* Its sheets draw over voice mode, not behind the modal. */}
            <SheetScope>
                {open ? (
                    <VoiceMode
                        chatId={chatId}
                        engine={voiceEngine}
                        onClose={onClose}
                        onBackToChat={onClose}
                        onPair={() => {
                            onClose();
                            router.push('/pair');
                        }}
                    />
                ) : null}
            </SheetScope>
        </Modal>
    );
}

/** Whether this build can open voice mode. */
export const voiceModeAvailable = voiceEngine !== null;
