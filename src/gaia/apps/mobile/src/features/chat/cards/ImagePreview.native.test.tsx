// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider } from '@/ui';

import { ImagePreview } from './ImagePreview';

jest.mock('expo-file-system', () => ({ File: class {}, Paths: { cache: '' } }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('ImagePreview', () => {
    it('is a labeled modal that the screen reader escape gesture closes', async () => {
        const onClose = jest.fn();
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <ImagePreview image={{ uri: 'data:image/png;base64,AA', mime: 'image/png', base64: 'AA' }} onClose={onClose} />
                </ThemeProvider>
            </SafeAreaProvider>,
        );
        const dialog = screen.getByTestId('image-preview');
        expect(dialog.props.accessibilityViewIsModal).toBe(true);
        expect(dialog.props.accessibilityLabel).toBe('Image viewer');
        await act(async () => dialog.props.onAccessibilityEscape());
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
