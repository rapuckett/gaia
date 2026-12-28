// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { boxOf, changeAttached, dropAttached } from '@/state/attachments';
import { currentOwner } from '@/state/owner';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ChatScreen } from './ChatScreen';

jest.mock('react-native-keyboard-controller', () => jest.requireActual('react-native-keyboard-controller/jest'));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('expo-router', () => ({
    router: { push: jest.fn() },
    useRouter: () => ({ push: jest.fn() }),
    useIsFocused: () => true,
    useNavigation: () => ({ openDrawer: jest.fn(), addListener: () => () => undefined }),
    useFocusEffect: jest.fn(),
    usePathname: () => '/',
    useSegments: () => [],
    useLocalSearchParams: () => ({}),
    useGlobalSearchParams: () => ({}),
}));

const CHAT = 'chat-1';
const SESSION = { id: CHAT, title: 'Quarterly planning', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 0, document_ids: ['a', 'b'] };
const docOf = (id: string) => ({ id, filename: `${id}.pdf`, filepath: `/d/${id}.pdf`, file_size: 10, chunk_count: 1, indexed_at: '2026-11-14T00:00:00Z', indexing_status: 'complete' });

const saved = Dimensions.get('window');
const windowIs = (width: number, height: number, fontScale: number) => Dimensions.set({ window: { ...saved, width, height, fontScale } });
afterEach(() => Dimensions.set({ window: saved }));

async function mount(ids = ['a', 'b']) {
    const client = createFakeClient({ sessions: [{ ...SESSION, document_ids: ids }], messages: { [CHAT]: [] }, documents: { documents: ids.map(docOf), total: ids.length, total_chunks: ids.length, total_size_bytes: 20 } as never });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<ChatScreen sessionId={CHAT} />, { wrapper: wrap });
    if (ids.length) await screen.findByTestId('docs-bar');
    await screen.findByTestId('chat-title');
}

const laidOut = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });
const lines = () => within(screen.getByTestId('doc-pill-a')).getByText('a.pdf').props.numberOfLines;
async function measure(body: number, pills = 220) {
    await laidOut('chat-title-room', 80);
    await laidOut('docs-count', 90);
    await laidOut('docs-pills', pills);
    await laidOut('doc-pill-a', 105);
    await laidOut('chat-body', body);
}
/** What is left of a body for the conversation under the documents. */
const conversation = (body: number, pills: number) => {
    const { maxHeight = Infinity, marginBottom = 0 } = StyleSheet.flatten(screen.getByTestId('docs-bar').props.style);
    return body - Math.min(maxHeight, 90 + pills + 12) - marginBottom;
};

describe('a chat’s documents at the largest text on a small phone', () => {
    it('sit in the part of the page that gives way to the message box, and scroll there', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        const body = within(screen.getByTestId('chat-body'));
        expect(body.getByTestId('docs-bar')).toBeTruthy();
        expect(within(body.getByTestId('docs-scroll-scroll')).getByTestId('doc-pill-b')).toBeTruthy();
    });

    it.each([
        ['two', ['a', 'b'], 220],
        ['five', ['a', 'b', 'c', 'd', 'e'], 500],
    ])('leave the conversation a third of the page with %s of them', async (_, ids, pills) => {
        windowIs(320, 568, 3.1);
        await mount(ids);
        await measure(400, pills);
        expect(screen.queryByTestId('chat-title')).toBeNull();
        expect(screen.getByTestId('chat-title-unseen').props.accessibilityLabel).toBe('Quarterly planning');
        // The body as laid out once the title's 80 are its own.
        await laidOut('chat-body', 480);
        expect(conversation(480, pills)).toBeGreaterThanOrEqual(480 / 3);
        expect(screen.getByTestId('docs-count')).toBeTruthy();
    });

    it('keep their count while some are hidden, until not one whole document fits beside it', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        await measure(700);
        expect(screen.getByTestId('chat-title')).toBeTruthy();

        await laidOut('chat-body', 200);
        expect(screen.queryByTestId('chat-title')).toBeNull();
        expect(screen.getByTestId('docs-count')).toBeTruthy();
        expect(lines()).toBe(2);

        await laidOut('chat-body', 180);
        expect(screen.queryByTestId('docs-count')).toBeNull();
        expect(screen.getByTestId('docs-count-unseen').props.accessibilityLabel).toBeTruthy();
    });

    it('bring the title back only with some room to spare', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        await measure(400);
        await laidOut('chat-body', 480);
        expect(screen.queryByTestId('chat-title')).toBeNull();
        await laidOut('chat-body', 606);
        expect(screen.queryByTestId('chat-title')).toBeNull();
        await laidOut('chat-body', 660);
        expect(screen.getByTestId('chat-title')).toBeTruthy();
    });

    it('stay as they are while a reply grows', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        await measure(400);
        await laidOut('chat-body', 480);
        const cap = () => StyleSheet.flatten(screen.getByTestId('docs-bar').props.style).maxHeight;
        const before = cap();
        for (const height of [20, 200, 900]) await laidOut('chat-transcript-area', height);
        expect(screen.queryByTestId('chat-title')).toBeNull();
        expect(screen.getByTestId('docs-count')).toBeTruthy();
        expect(before).toBeGreaterThan(0);
        expect(cap()).toBe(before);
    });

    it('leave a space above the conversation and end on a whole document, not the edge of the next', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        await measure(400, 214);
        await laidOut('doc-pill-b', 105);
        await laidOut('chat-body', 370);
        // Padding, the count line and its gap, then one pill and the gap to the second.
        expect(StyleSheet.flatten(screen.getByTestId('docs-bar').props.style)).toMatchObject({ maxHeight: 8 + 94 + 109, marginBottom: 12 });
    });

    it('leave the smaller space at normal text', async () => {
        windowIs(390, 844, 1);
        await mount();
        await laidOut('docs-count', 20);
        await laidOut('docs-pills', 92);
        await laidOut('doc-pill-a', 44);
        await laidOut('chat-body', 600);
        expect(StyleSheet.flatten(screen.getByTestId('docs-bar').props.style).marginBottom).toBe(8);
    });

    it('put each name on one line where two do not fit', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        await measure(40);
        expect(lines()).toBe(1);
        await laidOut('chat-body', 700);
        expect(lines()).toBe(2);
    });

    it('keeps Send on screen under files not yet sent, which scroll with one whole file showing', async () => {
        const box = boxOf(currentOwner(), CHAT);
        changeAttached(box, () => ['c0', 'c1'].map((id) => ({ id, key: id, name: `${id}.pdf`, uri: '', isImage: false, isMedia: false, status: 'uploaded' as const, serverUrl: `/f/${id}` })));
        windowIs(320, 568, 3.1);
        await mount([]);
        await laidOut('chat-title-room', 58);
        await laidOut('screen-room', 178);
        await laidOut('composer-chip-c0', 50);
        await laidOut('composer-chips-list', 104);
        await laidOut('composer-chips-box', 104);
        await laidOut('composer-text', 50);
        await laidOut('composer', 246);
        await waitFor(() => expect(screen.queryByTestId('chat-title')).toBeNull());
        await laidOut('screen-room', 236);
        const cap = () => StyleSheet.flatten(screen.getByTestId('composer-chips').props.style).maxHeight;
        await waitFor(() => expect(cap()).toBe(236 - (246 - 50 - 104) - 50));
        expect(screen.queryByTestId('chat-title')).toBeNull();
        dropAttached(box);
    });

    it('keeps the documents under the header on a wide window at normal text', async () => {
        windowIs(1024, 768, 1);
        await mount();
        expect(within(screen.getByTestId('chat-body')).queryByTestId('docs-bar')).toBeNull();
    });
});
