// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { isolate } from '@webui/i18n/registry';

import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { PrivacyRetention } from './PrivacyRetention';

let mockRefused = false;
jest.mock('@/api/routeAccess', () => ({
    ...jest.requireActual('@/api/routeAccess'),
    useDeviceRefused: () => mockRefused,
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const SAVED = { days: 30, deleted: 0 };

async function mount(days: number, put: () => ReturnType<typeof jsonResponse> = () => jsonResponse(SAVED)) {
    const { fetch, calls } = createRecordingFetch((call) => {
        if (new URL(call.url).pathname !== '/api/settings/chat-retention') return jsonResponse({}, 404);
        return call.method === 'PUT' ? put() : jsonResponse({ days });
    });
    const client = createHttpClient({ baseUrl: 'http://192.168.1.20:4200', token: null, fetch });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<PrivacyRetention initialOpen />, { wrapper });
    return calls;
}

async function saveAndConfirm() {
    await fireEvent.press(screen.getByTestId('retention-save'));
    await fireEvent.press(await screen.findByTestId('retention-confirm'));
}

const puts = (calls: { method?: string; body?: unknown }[]) => calls.filter((c) => c.method === 'PUT');

describeNative('Settings › Privacy › Delete old chats', () => {
    afterEach(() => {
        mockRefused = false;
    });

    it('shows the PC\'s setting in an editable control with Save off until something changes', async () => {
        const calls = await mount(90);
        expect(await screen.findByDisplayValue('90')).toBeTruthy();
        expect(screen.getByTestId('retention-enabled')).toBeTruthy();
        expect(screen.getByText(t('settings.retention.saveHint'))).toBeTruthy();
        expect(screen.getByText(t('settings.retention.hint'))).toBeTruthy();
        expect(screen.getByTestId('retention-save').props.accessibilityState?.disabled).toBe(true);
        expect(puts(calls)).toEqual([]);
    });

    it('saves the days and says nothing was older', async () => {
        const calls = await mount(0, () => jsonResponse({ days: 30, deleted: 0 }));
        await screen.findByTestId('retention-enabled');
        await fireEvent.press(screen.getByTestId('retention-enabled'));
        await saveAndConfirm();
        expect(await screen.findByText(t('settings.retention.savedNone', { days: 30 }))).toBeTruthy();
        expect(JSON.parse(String(puts(calls)[0].body))).toEqual({ days: 30 });
    });

    it('saves 0 when turned off and says chats are kept', async () => {
        const calls = await mount(90, () => jsonResponse({ days: 0, deleted: 0 }));
        await screen.findByDisplayValue('90');
        await fireEvent.press(screen.getByTestId('retention-enabled'));
        await fireEvent.press(screen.getByTestId('retention-save'));
        expect(await screen.findByText(t('settings.retention.savedOff'))).toBeTruthy();
        expect(JSON.parse(String(puts(calls)[0].body))).toEqual({ days: 0 });
    });

    it('says how many chats were deleted', async () => {
        await mount(90, () => jsonResponse({ days: 30, deleted: 2 }));
        await fireEvent.changeText(await screen.findByTestId('retention-days'), '30');
        await saveAndConfirm();
        expect(await screen.findByText(t.plural('settings.retention.deleted', 2, { days: 30 }))).toBeTruthy();
    });

    it('asks before turning deletion on, shows the days, and Cancel sends nothing and keeps the drafts', async () => {
        const calls = await mount(0);
        await screen.findByTestId('retention-enabled');
        await fireEvent.press(screen.getByTestId('retention-enabled'));
        await fireEvent.press(screen.getByTestId('retention-save'));
        expect(await screen.findByText(t('settings.retention.confirmTitle', { days: isolate('30', 'ltr') }))).toBeTruthy();
        expect(screen.getByText(t('settings.retention.confirmBody', { days: isolate('30', 'ltr') }))).toBeTruthy();
        await fireEvent.press(screen.getByTestId('retention-cancel'));
        expect(puts(calls)).toEqual([]);
        expect(await screen.findByDisplayValue('30')).toBeTruthy();
        expect(screen.getByTestId('retention-save').props.accessibilityState?.disabled).toBe(false);
    });

    it('asks before lowering the days, and confirming sends the PUT', async () => {
        const calls = await mount(90, () => jsonResponse({ days: 30, deleted: 0 }));
        await fireEvent.changeText(await screen.findByTestId('retention-days'), '30');
        await fireEvent.press(screen.getByTestId('retention-save'));
        expect(await screen.findByTestId('retention-confirm')).toBeTruthy();
        expect(puts(calls)).toEqual([]);
        await fireEvent.press(screen.getByTestId('retention-confirm'));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
    });

    it('saves a raise without asking', async () => {
        const calls = await mount(30, () => jsonResponse({ days: 60, deleted: 0 }));
        await fireEvent.changeText(await screen.findByTestId('retention-days'), '60');
        await fireEvent.press(screen.getByTestId('retention-save'));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(screen.queryByTestId('retention-confirm')).toBeNull();
    });

    it('refuses days outside 1 to 3,650 like the web, and sends nothing', async () => {
        const calls = await mount(90);
        const field = await screen.findByTestId('retention-days');
        for (const bad of ['0', '3651', '1.5', '']) {
            await fireEvent.changeText(field, bad);
            expect(screen.getByText(t('settings.retention.daysError'))).toBeTruthy();
            expect(screen.getByTestId('retention-save').props.accessibilityState?.disabled).toBe(true);
        }
        expect(puts(calls)).toEqual([]);
    });

    it('shows the fix line when the PC rejects the days with a 422', async () => {
        await mount(90, () => jsonResponse({ detail: 'bad days' }, 422));
        await fireEvent.changeText(await screen.findByTestId('retention-days'), '30');
        await saveAndConfirm();
        expect(await screen.findByText(t('settings.retention.fix'))).toBeTruthy();
    });

    it('shows the PC-only notice on a 403 and keeps the PC\'s value', async () => {
        await mount(90, () => jsonResponse({ detail: 'Do this on the PC running GAIA.' }, 403));
        await fireEvent.changeText(await screen.findByTestId('retention-days'), '30');
        await saveAndConfirm();
        expect(await screen.findByTestId('retention-pc-only')).toBeTruthy();
        await waitFor(() => expect(screen.getByDisplayValue('90')).toBeTruthy());
    });

    it('shows the switch off and the first days when the PC keeps every chat', async () => {
        await mount(0);
        expect(await screen.findByDisplayValue('30')).toBeTruthy();
        expect(screen.getByTestId('retention-save').props.accessibilityState?.disabled).toBe(true);
    });

    it('shows the value read only with the PC-only notice and no control when the device is refused', async () => {
        mockRefused = true;
        const calls = await mount(90);
        expect(await screen.findByTestId('retention-value')).toBeTruthy();
        expect(screen.getByTestId('retention-pc-only')).toBeTruthy();
        expect(screen.queryByTestId('retention-enabled')).toBeNull();
        expect(screen.queryByTestId('retention-save')).toBeNull();
        expect(puts(calls)).toEqual([]);
    });
});
