// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translate } from '@webui/i18n/registry';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { fitBreaks } from '@/ui/text/fitBreaks';
import { germanBreaks } from '@/ui/text/wordBreaks';
import { radius } from '@/ui/tokens/generated';

import { DocsBar } from './DocsBar';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

function shell(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return function Shell({ children }: { children: ReactNode }) {
        return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
        );
    };
}

/** A request the test answers when it chooses. */
function held<T>() {
    let answer!: (value: T) => void;
    let refuse!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => {
        answer = yes;
        refuse = no;
    });
    return { promise, answer, refuse };
}

const session = { id: 'chat-1', title: 'A chat', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 0, document_ids: ['a', 'b'] };
const docOf = (id: string) => ({ id, filename: `${id}.pdf`, filepath: `/d/${id}.pdf`, file_size: 10, chunk_count: 1, indexed_at: '2026-11-14T00:00:00Z', indexing_status: 'complete' });
type Node = { props: Record<string, unknown>; parent: Node | null };

async function mount() {
    const chat = { ...session };
    const client = createFakeClient({ sessions: [chat], documents: { documents: [docOf('a'), docOf('b')], total: 2, total_chunks: 2, total_size_bytes: 20 } as never });
    const asked: ReturnType<typeof held<void>>[] = [];
    const detach = jest.spyOn(client, 'detachDocument').mockImplementation(() => {
        const request = held<void>();
        asked.push(request);
        return request.promise;
    });
    const onFailed = jest.fn();
    await render(<DocsBar sessionId="chat-1" onFailed={onFailed} />, { wrapper: shell(client) });
    await screen.findByTestId('docs-bar');
    return { client, chat, detach, asked, onFailed };
}

const remove = (name: string) => screen.getByLabelText(new RegExp(`Remove.*${name}`));

describe('the count of a chat’s documents', () => {
    it.each(['en', 'de', 'es-419', 'pt-BR', 'ar'] as const)('never parts the number from its noun: %s', (locale) => {
        for (const key of ['docsBar.count.one', 'docsBar.count.other'] as const) {
            const said = translate(locale, key, { n: 2 });
            expect(said).toMatch(/2\u00A0\D|\D\u00A02/);
            expect(said).not.toMatch(/2 \p{L}|: 2/u);
        }
    });

    it('breaks a long German noun with a hyphen when it and its number have no line of their own', () => {
        const font = { size: 45, heavy: false };
        const drawn = germanBreaks(translate('de', 'docsBar.count.other', { n: 2 }));
        expect(fitBreaks(drawn, 260, font, font)).toContain('Do\u00ADku');
        expect(fitBreaks(drawn, 400, font, font)).toBe('2\u00A0Dokumente');
    });
});

describeNative('a document pill at the largest text', () => {
    afterEach(() => jest.restoreAllMocks());

    it('stops the count above the pills at twice the size, mark and words alike', async () => {
        atFontScale(3.1);
        await mount();
        const summary = screen.getByLabelText('2 documents added to this chat');
        expect(summary.props.maxFontSizeMultiplier).toBe(2);
        // The mark is centered on the first line as it is drawn.
        const line = StyleSheet.flatten(within(screen.getByTestId('docs-bar')).getByTestId('first-line').props.style).minHeight as number;
        expect(line).toBeLessThanOrEqual(StyleSheet.flatten(summary.props.style).lineHeight * 2);
    });

    it('grows its name to 1.6 times and keeps square-rounded corners for two lines', async () => {
        atFontScale(3.1);
        await mount();
        const pill = within(screen.getByTestId('doc-pill-a'));
        expect(pill.getByText('a.pdf').props.maxFontSizeMultiplier).toBe(1.6);
        expect(StyleSheet.flatten(screen.getByTestId('doc-pill-surface-a').props.style).borderRadius).toBe(radius.md);
    });
});

describeNative('removing a document from the chat', () => {
    it('shows it is busy at once and ignores a second tap', async () => {
        const { detach } = await mount();
        await fireEvent.press(remove('a.pdf'));
        expect(remove('a.pdf').props.accessibilityState.busy).toBe(true);
        await fireEvent.press(remove('a.pdf'));
        expect(detach).toHaveBeenCalledTimes(1);
        expect(remove('b.pdf').props.accessibilityState.busy).toBeFalsy();
    });

    it('goes when the PC answers, with an exit animation', async () => {
        const { asked, chat } = await mount();
        let node: Node | null = screen.getByTestId('doc-pill-a') as unknown as Node;
        while (node && !node.props.exiting) node = node.parent;
        expect(!!node?.props.exiting).toBe(true);
        await fireEvent.press(remove('a.pdf'));
        chat.document_ids = ['b'];
        await act(async () => asked[0]!.answer());
        await waitFor(() => expect(screen.queryByTestId('doc-pill-a')).toBeNull());
        expect(screen.getByTestId('doc-pill-b')).toBeTruthy();
    });

    it('fades the whole bar out with the last document', async () => {
        await mount();
        let node: Node | null = (screen.getByTestId('docs-bar') as unknown as Node).parent;
        while (node && !node.props.exiting) node = node.parent;
        expect(!!node?.props.exiting).toBe(true);
    });

    it('comes back and says why when the PC refuses, for each of two removals', async () => {
        const { asked, onFailed } = await mount();
        await fireEvent.press(remove('a.pdf'));
        await fireEvent.press(remove('b.pdf'));
        await act(async () => asked[0]!.refuse(new GaiaApiError(500, 'Disk is full.')));
        await act(async () => asked[1]!.refuse(new GaiaApiError(500, 'Disk is full.')));
        await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(2));
        expect(remove('a.pdf').props.accessibilityState.busy).toBeFalsy();
        expect(remove('b.pdf').props.accessibilityState.busy).toBeFalsy();
    });
});
