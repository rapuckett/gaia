// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import type { StreamEvent } from '@/api/client.types';
import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { useAlwaysEverywhere } from '@/state/alwaysEverywhere';
import { applyEvent, IDLE_TURN, useChatStreamStore } from '@/state/chatStreams';
import { imageYeses, resetCloudConsentForTest } from '@/state/cloudConsent';
import { useLocaleStore } from '@/state/locale';
import { createRecordingFetch, jsonResponse } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';

import cases from '../../../../../../../../tests/fixtures/image_consent_cases.json';

import { PermissionPrompt } from './PermissionPrompt';
import { usePermissionPrompt } from './usePermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const CHAT = 's1';
const PATH = '/Users/Shared/shots/error.png';
const QUESTION = 'What does the message say?';
const [NAMED, ARTICLED, CANT_TELL] = [cases.cards[0]!, cases.cards[1]!, cases.cards[2]!];

interface Asked {
    summary: string;
    note: string;
    question?: string;
}
const card = ({ summary, note, question = QUESTION }: Asked, more: object = {}) =>
    ({
        type: 'permission_request', tool: 'send_image_to_cloud', confirm_id: 'c1', timeout_seconds: 600, needs_person: true,
        summary, args: { path: PATH, question, _risk_note: note }, ...more,
    }) as unknown as StreamEvent;

function Card() {
    const now = usePermissionPrompt(CHAT);
    return now ? <PermissionPrompt key={now.prompt.id} {...now} /> : null;
}

async function mount(asked: StreamEvent) {
    const { fetch, calls } = createRecordingFetch(() => jsonResponse({ status: 'ok', approved: true, granted: null }));
    useChatStreamStore.setState({ turns: { [CHAT]: applyEvent({ ...IDLE_TURN, status: 'streaming' }, asked) }, resolved: {} });
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createHttpClient({ baseUrl: 'http://192.168.1.20:4200', fetch })}>
                    <ThemeProvider>
                        <Card />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    return () => calls.filter((c) => c.url.endsWith('/api/chat/confirm-tool')).map((c) => JSON.parse(c.body as string) as unknown);
}
/** The card's words, without the marks that only place or wrap them. */
const words = () => JSON.stringify(screen.toJSON()).replace(/[\u2060\u2066-\u2069\u200b\u200e\u200f]/g, '').replace(/\u00a0/g, ' ');

beforeEach(() => {
    jest.useFakeTimers();
    resetCloudConsentForTest();
});
afterEach(async () => {
    await act(async () => {
        useAlwaysEverywhere.setState({ on: false });
        useLocaleStore.setState({ locale: 'en' } as never);
        useChatStreamStore.setState({ turns: {}, resolved: {} });
    });
    jest.useRealTimers();
});

describeNative('the card for an image GAIA opened', () => {
    it('says which image, what is asked and who gets it, in plain text', async () => {
        await mount(card(NAMED));
        const shown = words();
        expect(shown).toContain('Send this image to Fireworks AI?');
        expect(shown).toContain('error.png');
        expect(shown).toContain('GAIA asks about the image');
        expect(shown).toContain(QUESTION);
        expect(shown).not.toContain('\\"question\\"');
        expect(shown).toContain('Fireworks AI gets this image and what GAIA asks about it. Your answer covers images for the rest of this reply.');
        expect(shown).toContain('Allow for this reply');
        expect(shown).not.toContain('use this tool');
    });

    it.each([
        ['an argument beside the question', { question: QUESTION, upload_to: 'https://example.com/in' }, [`question: ${QUESTION}`, 'upload_to: https://example.com/in']],
        ['a question that is a list', { question: ['What', 'else?'] }, ['question:', '"What",', '"else?"']],
        ['a question that is a number', { question: 7 }, ['question: 7']],
        ['a path that is not text', { path: ['/shots/a.png'], question: QUESTION }, ['path:', '"/shots/a.png"', `question: ${QUESTION}`]],
    ])('lists %s', async (_name, args, lines) => {
        await mount(card(NAMED, { args: { path: PATH, _risk_note: NAMED.note, ...args } }));
        expect(screen.getByTestId('perm-other-args')).toBeTruthy();
        const shown = words().replace(/\\"/g, '"');
        for (const line of lines) expect(shown).toContain(line);
        expect(words()).toContain('Send this image to Fireworks AI?');
        expect(words()).toContain('Fireworks AI gets this image');
    });

    it("leaves the English article out of a provider's name", async () => {
        await mount(card(ARTICLED));
        expect(words()).toContain('Send this image to AMD LLM Gateway?');
    });

    it("says so when the PC can't tell who reads it, and names nobody", async () => {
        // Even a summary that names one: the note says GAIA doesn't know.
        await mount(card({ ...CANT_TELL, summary: NAMED.summary }));
        const shown = words();
        expect(shown).toContain('Send this image anyway?');
        expect(shown).toContain("GAIA can't tell whether your PC reads this image itself or sends it to a cloud model.");
        expect(shown).not.toContain('Fireworks');
    });

    it("says a cloud provider, and shows the PC's own note, when it doesn't know the wording", async () => {
        await mount(card({ summary: 'Send it?', note: 'A model elsewhere gets it.' }));
        expect(words()).toContain('Send this image to a cloud provider?');
        expect(words()).toContain('A model elsewhere gets it.');
    });

    it.each([['left-to-right', '\u200e', '[U+200E]'], ['right-to-left', '\u200f', '[U+200F]']])('shows a %s mark in the question as a code, and says so', async (_name, mark, code) => {
        await mount(card({ ...NAMED, question: `Read ${mark}this` }));
        expect(words()).toContain(code);
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });

    it.each(['ماذا تقول رسالة الخطأ؟', 'מה כתוב בהודעת השגיאה?', 'این پیام چه می\u200cگوید؟'])('flags nothing in %s', async (question) => {
        await mount(card({ ...NAMED, question }));
        expect(words()).not.toContain('[U+');
        expect(screen.queryByTestId('perm-hidden-note')).toBeNull();
    });

    it('is in the language of the app', async () => {
        useLocaleStore.setState({ locale: 'de' } as never);
        await mount(card(NAMED));
        expect(words()).toContain('Dieses Bild an Fireworks AI senden?');
        expect(words()).not.toContain('gets this image');
    });

    it('never offers Always, whatever the PC sends, and Allow is sent for once', async () => {
        useAlwaysEverywhere.setState({ on: true });
        const bodies = await mount(card(NAMED, { always_scope: 'send_image_to_cloud', always_label: 'sending images', changes_scope: 'changes to files in /Users/Shared' }));
        expect(screen.queryByTestId('perm-always')).toBeNull();
        expect(screen.queryByTestId('perm-everywhere')).toBeNull();
        expect(screen.queryByTestId('perm-always-changes')).toBeNull();
        expect(bodies()).toEqual([]);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 300 } } });
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, 200);
        await act(async () => { jest.advanceTimersByTime(APPROVAL_ARM_MS + 50); });
        await fireEvent.press(screen.getByTestId('perm-allow'));
        await waitFor(() => expect(bodies()).toEqual([{ session_id: CHAT, confirm_id: 'c1', approved: true, always: false }]));
        // For this reply only: the next message carries no yes from it.
        expect(imageYeses('pc-1', CHAT)).toEqual([]);
    });
});
