// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import PermissionGalleryRoute from '@/app/dev/permission';
import { translator } from '@/i18n/useT';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    Redirect: () => null,
    useLocalSearchParams: () => ({ only: 'shell' }),
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const opts = { includeHiddenElements: true };

describeNative('/dev/permission replay controls', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('Show it again holds the card again, and Reset clears the last answer', async () => {
        render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <PermissionGalleryRoute />
            </SafeAreaProvider>,
        );
        const allow = () => screen.getByText(t('prompt.allowOnce'), opts);
        await act(async () => {
            jest.advanceTimersByTime(APPROVAL_ARM_MS + 50);
        });
        fireEvent.press(allow());
        expect(screen.getByText(/Last answer: shell: once/)).toBeTruthy();

        fireEvent.press(screen.getByText('Reset last answer'));
        expect(screen.getByText('Last answer: none')).toBeTruthy();

        fireEvent.press(screen.getByText('Show it again'));
        fireEvent.press(allow());
        expect(screen.getByText('Last answer: none')).toBeTruthy();
        await act(async () => {
            jest.advanceTimersByTime(APPROVAL_ARM_MS + 50);
        });
        fireEvent.press(allow());
        expect(screen.getByText(/Last answer: shell: once/)).toBeTruthy();
    });
});
