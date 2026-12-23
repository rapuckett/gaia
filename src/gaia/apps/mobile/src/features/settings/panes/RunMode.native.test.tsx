// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { RunModesView } from '@/api/client.types';
import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import RunMode from './RunMode';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('../openSettings', () => ({ openSettings: jest.fn() }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const chat = (model: string, display_name: string, provider: 'local' | 'fireworks', customized = false) => ({
    model, display_name, provider, provider_name: provider === 'fireworks' ? 'Fireworks AI' : null,
    default_model: customized ? 'fireworks.qwen3p6' : model, default_display_name: customized ? 'Qwen3.6' : display_name, customized,
});
const MODES: RunModesView = {
    active: 'local',
    modes: [
        { id: 'local', active: true, chat: chat('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B', 'local'), capabilities: [] },
        { id: 'cloud', active: false, chat: chat('fireworks.kimi-k2', 'Kimi K2', 'fireworks', true), capabilities: [] },
    ],
};
const PROVIDERS = {
    providers: [
        { id: 'local', name: 'Local', remote: false, privacy_notice: '', configured: true, blocked: false },
        { id: 'fireworks', name: 'Fireworks AI', remote: true, privacy_notice: t('providers.fireworks.notice'), configured: true, blocked: false },
    ],
    lemonade_error: null,
};
const listed = (id: string, display_name: string) => ({ id, display_name, downloaded: true, available: true, context_length: null, labels: [], rank: null, note: null, evidence: null });

async function mount(running = false, providers = PROVIDERS) {
    const { fetch, calls } = createRecordingFetch((call) => {
        const path = new URL(call.url).pathname;
        if (path === '/api/run-modes') return jsonResponse(MODES);
        if (path.startsWith('/api/run-modes/')) return jsonResponse({ ...MODES, active: 'cloud' });
        if (path === '/api/providers/list') return jsonResponse(providers);
        if (path === '/api/providers/local/models') return jsonResponse({ provider: 'local', models: [listed('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B')] });
        if (path === '/api/providers/fireworks/models') return jsonResponse({ provider: 'fireworks', models: [listed('fireworks.qwen3p6', 'Qwen3.6'), listed('fireworks.kimi-k2', 'Kimi K2')] });
        if (path === '/api/providers/active') return jsonResponse({ provider: 'local', model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', label: null, remote: false, is_default: true, downloaded: true });
        if (path === '/api/chat/active') return jsonResponse({ session_ids: running ? ['chat-1'] : [], queued: [], awaiting_user: {} });
        return jsonResponse({}, 404);
    });
    const client = createHttpClient({ baseUrl: 'http://192.168.1.20:4200', token: null, fetch });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<RunMode />, { wrapper });
    await screen.findByTestId('run-mode-card-cloud');
    const writes = () => calls.filter((c) => c.method !== 'GET' && c.method !== undefined).map((c) => ({ method: c.method, path: new URL(c.url).pathname, body: c.body ? JSON.parse(c.body) : undefined }));
    return writes;
}

describeNative('Settings › Run mode', () => {
    it('while a reply is being written, says modes change when it finishes and keeps the switch off', async () => {
        await mount(true);
        expect(await screen.findByTestId('run-mode-turn-running')).toHaveTextContent('A reply is being written. You can change modes when it finishes.');
        await waitFor(() => expect(screen.getByTestId('run-mode-use-cloud')).toBeDisabled());
    });

    it('with Local only on, a tap on Use Cloud says why and switches nothing', async () => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        const writes = await mount(false, { ...PROVIDERS, providers: PROVIDERS.providers.map((p) => ({ ...p, blocked: p.remote })) });
        const use = await screen.findByTestId('run-mode-use-cloud');
        const reason = t('settings.privacy.localOnlyBlocked');
        expect(use.props.accessibilityHint).toBe(reason);
        await fireEvent.press(use);
        expect(await screen.findByTestId('run-mode-use-cloud-reason')).toHaveTextContent(reason);
        await fireEvent(use, 'accessibilityTap');
        expect(announce).toHaveBeenCalledWith(reason);
        expect(writes()).toEqual([]);
        announce.mockRestore();
    });

    it('asks for the cloud consent before Use Cloud, then switches through the run-modes route', async () => {
        const writes = await mount();
        await waitFor(() => expect(screen.getByTestId('run-mode-use-cloud')).toBeEnabled());
        fireEvent.press(screen.getByTestId('run-mode-use-cloud'));
        expect(await screen.findByText(t('providers.fireworks.notice'))).toBeTruthy();
        expect(writes()).toEqual([]);

        fireEvent.press(screen.getByText(/^Use .?Kimi K2.?$/));
        await waitFor(() => expect(writes()).toEqual([{ method: 'POST', path: '/api/run-modes/select', body: { mode: 'cloud' } }]));
    });

    it("puts a customized mode back on its default without asking, as it moves nothing to the cloud", async () => {
        const writes = await mount();
        fireEvent.press(screen.getByTestId('run-mode-reset-cloud'));
        await waitFor(() => expect(writes()).toEqual([{ method: 'POST', path: '/api/run-modes/cloud/reset', body: undefined }]));
    });
});
