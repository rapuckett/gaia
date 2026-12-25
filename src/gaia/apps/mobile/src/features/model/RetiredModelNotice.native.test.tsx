// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';

import { RetiredModelNotice } from './RetiredModelNotice';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const SENTENCE = /Fireworks is retiring .*kimi\u2011old.*kimi\u2011new/;

async function mount(to = 'kimi-new', display_name?: string) {
    const client = createFakeClient({
        activeModel: { provider: 'fireworks', model: to, display_name, label: null, remote: true, is_default: true, restore: { status: 'none', message: null, moved_from: 'kimi-old', moved_to: to } },
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <RetiredModelNotice />
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
}

describeNative('the moved model notice', () => {
    it('uses the display names the phone has, and the last part of an id without one', async () => {
        await mount('accounts/fireworks/models/kimi-k2p6', 'Kimi K2.6');
        expect(await screen.findByText(/Kimi K2\.6/)).toBeTruthy();
        expect(screen.queryByText(/accounts\/fireworks|kimi.k2p6/)).toBeNull();
        await screen.unmount();
        await mount('accounts/fireworks/models/kimi-k2p7');
        expect(await screen.findByText(/kimi\u2011k2p7/)).toBeTruthy();
        expect(screen.queryByText(/accounts\/fireworks/)).toBeNull();
    });

    it('gives a name no place to break, and tells a screen reader the normal characters', async () => {
        await mount('accounts/fireworks/models/kimi-k2p6', 'Kimi K2.6');
        const shown = await screen.findByText(/Kimi K2\.6/);
        expect(screen.getByText(/kimi\u2011old/)).toBeTruthy();
        expect(screen.getByLabelText(/kimi-old.*Kimi K2\.6/)).toBeTruthy();
        expect(shown).toBeTruthy();
    });

    it('cuts a name too long for one line in the middle', async () => {
        const long = `kimi-${'x'.repeat(200)}-end`;
        await mount(`accounts/fireworks/models/${long}`);
        expect(await screen.findByText(/kimi\u2011x*\u2060\u2026\u2060x*\u2011end/)).toBeTruthy();
        expect(screen.getByLabelText(new RegExp(long))).toBeTruthy();
    });

    it('names both models, and closing it is remembered for that move only', async () => {
        await mount();
        expect(await screen.findByText(SENTENCE)).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Dismiss'));
        await waitFor(() => expect(screen.queryByText(SENTENCE)).toBeNull());
        await screen.unmount();
        await mount();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(screen.queryByText(SENTENCE)).toBeNull();
        await screen.unmount();
        await mount('kimi-newer');
        expect(await screen.findByText(/kimi\u2011newer/)).toBeTruthy();
    });

    it('goes to the model page', async () => {
        await mount('kimi-other');
        fireEvent.press(await screen.findByText('Pick a model'));
        expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ section: 'model' }) }), expect.anything());
    });
});
