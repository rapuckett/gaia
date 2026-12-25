// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { Modal, StatusBar, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SheetScope, useTheme, WindowPane } from '@/ui';

/** The microphone explainer or denied card on its own full screen; a native Modal is a new window, so it carries the theme itself. */
export function MicModal({ onClose, children }: { onClose: () => void; children: ReactNode }) {
    const { scheme, colors } = useTheme();
    return (
        <Modal visible animationType="slide" presentationStyle="fullScreen" backdropColor={colors.bgPrimary} onRequestClose={onClose}>
            <SafeAreaProvider>
                <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
                <View style={{ flex: 1, backgroundColor: colors.bgPrimary }} accessibilityViewIsModal aria-modal onAccessibilityEscape={onClose} testID="mic-modal">
                    {/* Its sheets draw over it, not behind the modal. */}
                    <SheetScope>
                        <WindowPane>{children}</WindowPane>
                    </SheetScope>
                </View>
            </SafeAreaProvider>
        </Modal>
    );
}
