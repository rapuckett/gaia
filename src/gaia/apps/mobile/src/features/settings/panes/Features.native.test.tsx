// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { HarnessView } from '@/api/client.types';
import { harnessIn, ONE_AGENT, TWO_AGENTS } from '@/api/fake';
import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import Features from './Features';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

async function mount(view: HarnessView, put: () => ReturnType<typeof jsonResponse> = () => jsonResponse(view), agents = ONE_AGENT) {
    const { fetch, calls } = createRecordingFetch((call) => (call.method === 'PUT' ? put() : jsonResponse(call.url.includes('/api/agent-programs') ? agents : view)));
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
    await render(<Features />, { wrapper });
    await screen.findByTestId('features-modes');
    return () => calls.filter((c) => c.method === 'PUT').map((c) => ({ path: new URL(c.url).pathname, body: JSON.parse(c.body!) }));
}

describeNative('Settings › Features', () => {
    it("says why Automatic picked its mode with your PC's memory, and picking a mode sends it with no overrides", async () => {
        const puts = await mount(harnessIn('light'));
        expect(screen.getByText(/Light on your PC, which has .*16 GB.* of memory\./)).toBeTruthy();
        fireEvent.press(screen.getByText(t('features.mode.balanced.name')));
        await waitFor(() => expect(puts()).toEqual([{ path: '/api/harness', body: { mode: 'balanced', overrides: {} } }]));
    });

    it('keeps Automatic when a part is switched, sending the part as an override of the mode in effect', async () => {
        const puts = await mount(harnessIn('light'));
        fireEvent.press(screen.getByText(t('features.customize')));
        fireEvent.press(await screen.findByTestId('features-part-web'));
        await waitFor(() => expect(puts()).toEqual([{ path: '/api/harness', body: { mode: 'auto', overrides: { web: false } } }]));
    });

    it("tells a refused change in our words, not the PC's", async () => {
        const refusal = { detail: { status: 'features_chat_busy', message: 'GAIA is answering in a chat.' } };
        await mount(harnessIn('light'), () => jsonResponse(refusal, 409));
        fireEvent.press(screen.getByText(t('features.mode.full.name')));
        expect(await screen.findByText(t('features.error.chatBusy'))).toBeTruthy();
        expect(screen.queryByText(/GAIA is answering in a chat/)).toBeNull();
    });

    it('selects the pressed mode with a spinner before the PC answers, and goes back when the change fails', async () => {
        let answer!: (r: ReturnType<typeof jsonResponse>) => void;
        const held = new Promise<ReturnType<typeof jsonResponse>>((resolve) => (answer = resolve));
        await mount(harnessIn('light'), () => held as never);
        const full = () => screen.getByTestId('features-modes-option-full');
        expect(full()).not.toBeChecked();
        fireEvent.press(full());
        await waitFor(() => expect(full()).toBeChecked());
        expect(full()).toBeBusy();
        expect(screen.getByTestId('features-modes-option-auto')).not.toBeChecked();
        answer(jsonResponse({ detail: { status: 'features_chat_busy', message: 'busy' } }, 409));
        expect(await screen.findByText(t('features.error.chatBusy'))).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('features-modes-option-auto')).toBeChecked());
        expect(full()).not.toBeChecked();
        expect(full()).not.toBeBusy();
    });

    describe('the Document search note', () => {
        const open = () => fireEvent.press(screen.getByTestId('features-customize-toggle'));
        const note = () => screen.queryByText(new RegExp(`${t('features.part.document_search.frees')}.*GB`));

        it('says turning it off frees the search model on Full\u2011featured with Memory off', async () => {
            await mount(harnessIn('light', { harness: 'gaiapy' }), undefined, TWO_AGENTS);
            open();
            expect(await screen.findByText(new RegExp(`${t('features.part.document_search.frees')}.*GB`))).toBeTruthy();
            expect(screen.getByText(new RegExp(t('features.part.document_search.what').slice(0, 20)))).toBeTruthy();
        });

        it('says nothing about freeing it on Full\u2011featured while Memory is on', async () => {
            await mount(harnessIn('full', { harness: 'gaiapy' }), undefined, TWO_AGENTS);
            open();
            await screen.findByTestId('features-part-document_search');
            expect(note()).toBeNull();
        });

        it('searches by words and frees nothing on Fast and light, with Memory off or on', async () => {
            await mount(harnessIn('light', { harness: 'gaiacpp' }), undefined, TWO_AGENTS);
            open();
            expect(await screen.findByText(new RegExp(t('features.part.document_search.whatWords').slice(0, 30)))).toBeTruthy();
            expect(note()).toBeNull();
            await screen.unmount();
            await mount(harnessIn('full', { harness: 'gaiacpp' }), undefined, TWO_AGENTS);
            open();
            await screen.findByTestId('features-part-document_search');
            expect(note()).toBeNull();
        });

        it.each(['light', 'full'] as const)('searches by meaning on a PC with one agent, and frees the search model in %s', async (mode) => {
            await mount(harnessIn(mode));
            open();
            expect(await screen.findByText(new RegExp(`${t('features.part.document_search.frees')}.*GB`))).toBeTruthy();
            const firstSentence = (key: 'what' | 'whatWords') => new RegExp(t(`features.part.document_search.${key}`).split('.')[0]!);
            expect(screen.getByText(firstSentence('what'))).toBeTruthy();
            expect(screen.queryByText(firstSentence('whatWords'))).toBeNull();
        });
    });

    describe('why a part is off or unreliable', () => {
        const open = () => fireEvent.press(screen.getByTestId('features-customize-toggle'));

        it('says each reason on its part: not offered, off for memory, failed tests, not tested', async () => {
            await mount(harnessIn('balanced', {
                model_off: ['pictures'],
                unreliable: { pictures: 'failed_tests', email: 'not_tested', web: 'failed_tests' },
                parts: { ...harnessIn('balanced').parts, email: true, web: true },
            }));
            open();
            await screen.findByTestId('features-part-pictures');
            const model = 'Gemma 4 E4B';
            const note = (part: string) => within(screen.getByTestId(`features-part-${part}`));
            expect(note('pictures').getByText(new RegExp(`${t('features.notOffered.all', { model })}.*${t('features.unreliable.failed_tests', { model })}`))).toBeTruthy();
            expect(note('media').getByText(new RegExp(t('features.offForMemory')))).toBeTruthy();
            expect(note('email').getByText(new RegExp(`${t('features.unreliable', { model })}.*${t('features.unreliable.not_tested', { model })}`))).toBeTruthy();
            expect(note('web').getByText(new RegExp(t('features.unreliable.failed_tests', { model })))).toBeTruthy();
            expect(note('memory').queryByText(new RegExp(t('features.offForMemory')))).toBeNull();
        });

        it("says a model hasn't been measured on Automatic's line, and not once the mode is chosen", async () => {
            await mount(harnessIn('balanced', { measured: false }));
            expect(screen.getByText(new RegExp(t('features.notMeasured', { model: 'Gemma 4 E4B' })))).toBeTruthy();
            await screen.unmount();
            await mount(harnessIn('balanced', { measured: false, auto: false, auto_reason: null }));
            expect(screen.queryByText(new RegExp(t('features.notMeasured', { model: 'Gemma 4 E4B' })))).toBeNull();
        });

        it.each([
            { name: 'Pictures', part: 'pictures' },
            { name: 'Music and speech', part: 'media' },
            { name: 'Email and calendar', part: 'email' },
        ])('lists $name as its own part', async ({ name, part }) => {
            await mount(harnessIn('full'));
            open();
            expect(await screen.findByTestId(`features-part-${part}`)).toBeTruthy();
            expect(screen.getByText(name)).toBeTruthy();
        });

        it("sends overrides against the mode's base, not the parts Automatic added on top", async () => {
            const view = harnessIn('light');
            const puts = await mount({ ...view, parts: { ...view.parts, media: true } });
            open();
            fireEvent.press(await screen.findByTestId('features-part-web'));
            await waitFor(() => expect(puts()).toEqual([{ path: '/api/harness', body: { mode: 'auto', overrides: { media: true, web: false } } }]));
        });
    });
});
