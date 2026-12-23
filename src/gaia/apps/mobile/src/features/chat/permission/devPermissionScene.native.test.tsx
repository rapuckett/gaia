// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import PermissionGalleryRoute from '@/app/dev/permission';
import { translator } from '@/i18n/useT';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

let mockOnly = 'shell';
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    Redirect: () => null,
    useLocalSearchParams: () => ({ only: mockOnly }),
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const opts = { includeHiddenElements: true };

const SCENES: [string, string, string?][] = [
    ['shell', t('prompt.allowOnce')],
    ['files-one', 'Save file'],
    ['files-many', 'Save 8 files'],
    ['files-replace', 'Replace file'],
    ['files-add', 'Add to file'],
    ['files-outside', 'Save file'],
    ['chat-only-new', 'Save file', 'Allow new files in reports for this chat'],
    ['chat-only-existing', t('prompt.allowForChat'), 'Allow reading files in reports for this chat'],
    ['changes', 'Save file', 'More choices'],
];

const mount = () =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <PermissionGalleryRoute />
        </SafeAreaProvider>,
    );

describeNative('/dev/permission scenes', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it.each(SCENES)('%s: shows its primary button, holds again after Show it again, and resets', async (id, primary, extra) => {
        mockOnly = id;
        mount();
        const allow = () => screen.getByText(primary, opts);
        expect(allow()).toBeTruthy();
        if (extra) expect(screen.getByText(extra, opts)).toBeTruthy();
        await act(async () => {
            jest.advanceTimersByTime(APPROVAL_ARM_MS + 50);
        });
        fireEvent.press(allow());
        expect(screen.getByText(new RegExp(`Last answer: ${id}: once`))).toBeTruthy();

        fireEvent.press(screen.getByText('Reset last answer'));
        expect(screen.getByText('Last answer: none')).toBeTruthy();

        fireEvent.press(screen.getByText('Show it again'));
        fireEvent.press(allow());
        expect(screen.getByText('Last answer: none')).toBeTruthy();
        await act(async () => {
            jest.advanceTimersByTime(APPROVAL_ARM_MS + 50);
        });
        fireEvent.press(allow());
        expect(screen.getByText(new RegExp(`Last answer: ${id}: once`))).toBeTruthy();
    });

    it('ten: the 10-second card is not expired right after mount, nor after Show it again', async () => {
        mockOnly = 'ten';
        mount();
        const expired = () => screen.queryByText(t('prompt.expired'), opts);
        expect(expired()).toBeNull();
        await act(async () => {
            jest.advanceTimersByTime(5000);
        });
        fireEvent.press(screen.getByText('Show it again'));
        expect(expired()).toBeNull();
        await act(async () => {
            jest.advanceTimersByTime(9000);
        });
        expect(expired()).toBeNull();
    });
});
