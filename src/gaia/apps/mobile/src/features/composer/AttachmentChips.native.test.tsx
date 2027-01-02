// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { isolate } from '@webui/i18n/registry';

import { useLocaleStore } from '@/state/locale';
import { ThemeProvider } from '@/ui';

import { AttachmentChips } from './AttachmentChips';
import type { Attachments } from './useAttachments';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>{children}</ThemeProvider>
    </SafeAreaProvider>
);

const ENGLISH = 'This file is empty.';
const error = `${isolate('هذا الملف فارغ.', 'rtl')} ${isolate(`(${ENGLISH})`, 'ltr')}`;

beforeEach(() => useLocaleStore.getState().setLocale('ar'));
afterEach(() => useLocaleStore.getState().setLocale(null));

describeNative('AttachmentChips', () => {
    it('keeps a failed chip status gloss inline, off the chip border', async () => {
        const attachments = {
            items: [{ id: '1', name: 'notes.doc', uri: 'file:///notes.doc', isImage: false, isMedia: false, key: 'k', status: 'failed', error }],
            similar: [],
            remove: () => undefined,
        } as unknown as Attachments;
        await render(<AttachmentChips attachments={attachments} />, { wrapper: wrap });
        expect(screen.getByTestId('composer-attachments')).toHaveTextContent(`(${ENGLISH})`, { exact: false });
        expect(screen.queryByText(ENGLISH)).toBeNull();
    });
});

const failed = (id: string, retryable: boolean) => ({ id, name: `${id}.txt`, uri: `file:///${id}`, isImage: false, isMedia: false, key: id, status: 'failed' as const, error: `${id} was refused`, retryable });
const box = (change: Partial<Attachments>) => ({ items: [], similar: [], remove: jest.fn(), resolveSimilar: jest.fn(), retryFailed: jest.fn(), ...change }) as unknown as Attachments;

describeNative('failed uploads and possible repeats', () => {
    beforeEach(() => useLocaleStore.getState().setLocale('en'));

    it('retries or removes several failed uploads together, each still saying why it failed', async () => {
        const attachments = box({ items: [failed('a', true), failed('b', false)] });
        await render(<AttachmentChips attachments={attachments} />, { wrapper: wrap });
        expect(screen.getByText('a was refused')).toBeTruthy();
        expect(screen.getByText('b was refused')).toBeTruthy();
        await fireEvent.press(screen.getByText('Retry uploads (1)'));
        expect(attachments.retryFailed).toHaveBeenCalledTimes(1);
        await fireEvent.press(screen.getByText('Remove failed uploads (2)'));
        expect(jest.mocked(attachments.remove).mock.calls).toEqual([['a'], ['b']]);
    });

    it('offers one interrupted upload another try', async () => {
        await render(<AttachmentChips attachments={box({ items: [failed('a', true)] })} />, { wrapper: wrap });
        expect(screen.getByText('Try again')).toBeTruthy();
        expect(screen.getByText('Remove')).toBeTruthy();
    });

    it('adds nothing under one refused file', async () => {
        await render(<AttachmentChips attachments={box({ items: [failed('a', false)] })} />, { wrapper: wrap });
        expect(screen.queryByTestId('composer-recovery')).toBeNull();
    });

    it('names possible repeats and asks whether to attach them, with or without other files', async () => {
        const attachments = box({ similar: [{ uri: 'file:///r.pdf', name: 'report.pdf' }] });
        await render(<AttachmentChips attachments={attachments} />, { wrapper: wrap });
        expect(screen.getByText('Possible repeats (1)')).toBeTruthy();
        expect(screen.getByTestId('composer-similar')).toHaveTextContent('report.pdf', { exact: false });
        await fireEvent.press(screen.getByText('Attach anyway'));
        expect(attachments.resolveSimilar).toHaveBeenLastCalledWith(true);
        await fireEvent.press(screen.getByText('Skip'));
        expect(attachments.resolveSimilar).toHaveBeenLastCalledWith(false);
    });
});
