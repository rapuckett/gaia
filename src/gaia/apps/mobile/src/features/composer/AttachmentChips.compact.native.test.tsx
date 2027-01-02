// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { AttachmentChips } from './AttachmentChips';
import type { Attachments } from './useAttachments';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: jest.fn() }));
const mockWindow = jest.requireMock('react-native/Libraries/Utilities/useWindowDimensions').default as jest.Mock;

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const file = (n: number, over: Record<string, unknown> = {}) => ({ id: `f${n}`, name: `file${n}.txt`, uri: `file:///file${n}.txt`, isImage: false, isMedia: false, key: `k${n}`, status: 'done', ...over });

function attachmentsOf(items: unknown[]) {
    return { items, similar: [], remove: jest.fn() } as unknown as Attachments;
}

function windowSize(width: number, height: number) {
    mockWindow.mockReturnValue({ width, height, scale: 2, fontScale: 1 });
}


describeNative('AttachmentChips on a short screen', () => {
    const four = () => attachmentsOf([file(1), file(2), file(3), file(4)]);

    it('shows two rows and a "+2 more" button on a 375x667 screen, and the button shows all four', async () => {
        windowSize(375, 667);
        await render(<AttachmentChips attachments={four()} />, { wrapper: wrap });
        expect(screen.getByText('file1.txt')).toBeTruthy();
        expect(screen.getByText('file2.txt')).toBeTruthy();
        expect(screen.queryByText('file3.txt')).toBeNull();
        await fireEvent.press(screen.getByText(t('mobileApp.composer.moreAttachments', { n: 2 })));
        for (const n of [1, 2, 3, 4]) expect(screen.getByText(`file${n}.txt`)).toBeTruthy();
        expect(screen.queryByText(t('mobileApp.composer.moreAttachments', { n: 2 }))).toBeNull();
    });

    it('lists a failed attachment among the visible rows even when it came last', async () => {
        windowSize(375, 667);
        const items = [file(1), file(2), file(3), file(4, { status: 'failed', error: 'Too big.' })];
        await render(<AttachmentChips attachments={attachmentsOf(items)} />, { wrapper: wrap });
        expect(screen.getByText('file4.txt')).toBeTruthy();
        expect(screen.getByText('Too big.')).toBeTruthy();
        expect(screen.queryByText('file3.txt')).toBeNull();
    });

    it('shows all four on a regular 390x844 screen, with no button', async () => {
        windowSize(390, 844);
        await render(<AttachmentChips attachments={four()} />, { wrapper: wrap });
        for (const n of [1, 2, 3, 4]) expect(screen.getByText(`file${n}.txt`)).toBeTruthy();
        expect(screen.queryByText(t('mobileApp.composer.moreAttachments', { n: 2 }))).toBeNull();
    });
});
