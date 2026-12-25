// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { keepTogether } from '@webui/i18n/registry';

import type { ActiveModel } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import { ModelRestoreNotice } from './ModelRestoreNotice';

const t = translator('en');
const ACTIVE: ActiveModel = { provider: 'local', model: 'm', label: 'Gemma 4 E4B', remote: false, is_default: true };

async function mount(restore: ActiveModel['restore'], onPick = jest.fn()) {
    const client = createFakeClient({ activeModel: { ...ACTIVE, restore } });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<ModelRestoreNotice onPick={onPick} />, { wrapper: wrap });
    return onPick;
}

describe('ModelRestoreNotice', () => {
    it('a failed restore offers Pick a model, which opens the picker and clears the notice', async () => {
        const onPick = await mount({ status: 'failed', message: 'Could not restore Claude.' });
        expect(await screen.findByText(/Could not restore Claude\./)).toBeTruthy();
        fireEvent.press(screen.getByText(t('startup.pickModel')));
        expect(onPick).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByText(/Could not restore Claude\./)).toBeNull());
    });

    it('a restore that worked says so without a Pick a model action', async () => {
        await mount({ status: 'restored', message: 'Restored Gemma.' });
        expect(await screen.findByText(t('mobileApp.model.restored', { name: keepTogether('Gemma 4 E4B') }))).toBeTruthy();
        expect(screen.queryByText(t('startup.pickModel'))).toBeNull();
    });

    it('keeps the model name in the sentence as one isolated unit', async () => {
        await mount({ status: 'restored', message: 'Restored your saved model, Gemma 4 E4B.' });
        expect(await screen.findByText(`Restored your saved model, ${keepTogether('Gemma 4 E4B')}.`)).toBeTruthy();
    });

    it('shows nothing when there is nothing to report', async () => {
        await mount({ status: 'none', message: null });
        expect(screen.queryByTestId('model-restore-notice')).toBeNull();
    });

    it("keeps the PC's failure text off the sentence, on its own left-to-right line", async () => {
        await mount({ status: 'failed', message: 'API key is missing.' });
        const sentence = await screen.findByText(t('mobileApp.model.restoreFailed'));
        expect(sentence.props.children).not.toContain('API key');
        expect(StyleSheet.flatten(screen.getByText(/API key is missing\./).props.style)).toMatchObject({ writingDirection: 'ltr' });
    });

    it('with its parts, gives only the reason under our sentence', async () => {
        const reason = 'it has no working key';
        await mount({ status: 'failed', message: `Couldn't restore your last model, x: ${reason}. Pick a model to continue.`, model: 'x', reason, reason_code: 'no_key' });
        expect(await screen.findByText(t('mobileApp.model.restoreReason.no_key'))).toBeTruthy();
        expect(screen.getByText(t('mobileApp.model.restoreFailed'))).toBeTruthy();
        expect(screen.queryByText(/Pick a model to continue/)).toBeNull();
    });

    it("shows a reason it has no words for as the PC sent it", async () => {
        const reason = 'Lemonade reports no NPU';
        await mount({ status: 'failed', message: `Couldn't restore your last model, x: ${reason}. Pick a model to continue.`, model: 'x', reason, reason_code: null });
        expect(await screen.findByText(/^\W?Lemonade reports no NPU\W?$/)).toBeTruthy();
    });

    it("a restore that worked names the model in our sentence and shows no detail line", async () => {
        await mount({ status: 'restored', message: 'Put back the saved model.' });
        expect(await screen.findByText(t('mobileApp.model.restored', { name: keepTogether('Gemma 4 E4B') }))).toBeTruthy();
        expect(screen.queryByText('Put back the saved model.')).toBeNull();
    });
});

describe('ModelRestoreNotice motion', () => {
    it('draws its notice inside an animated view, so it fades and collapses instead of popping', async () => {
        if (Platform.OS === 'web') return;
        await mount({ status: 'failed', message: 'Could not restore the motion model.' });
        const notice = await screen.findByTestId('model-restore-notice');
        let animated = false;
        for (let up = notice.parent as { parent: unknown; props: Record<string, unknown> } | null; up; up = up.parent as typeof up) {
            if (typeof up.props.exiting === 'function') animated = true;
        }
        expect(animated).toBe(true);
    });
});
