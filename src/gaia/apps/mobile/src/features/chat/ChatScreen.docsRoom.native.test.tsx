// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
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

async function mount() {
    const client = createFakeClient({ sessions: [SESSION], messages: { [CHAT]: [] }, documents: { documents: [docOf('a'), docOf('b')], total: 2, total_chunks: 2, total_size_bytes: 20 } as never });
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
    await screen.findByTestId('docs-bar');
    await screen.findByTestId('chat-title');
}

const laidOut = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });
const lines = () => within(screen.getByTestId('doc-pill-a')).getByText('a.pdf').props.numberOfLines;
async function measure(body: number) {
    await laidOut('chat-title-room', 80);
    await laidOut('docs-count', 90);
    await laidOut('docs-pills', 220);
    await laidOut('doc-pill-a', 105);
    await laidOut('chat-body', body);
}

describe('a chat’s documents at the largest text on a small phone', () => {
    it('sit in the part of the page that gives way to the message box, and scroll there', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        const body = within(screen.getByTestId('chat-body'));
        expect(body.getByTestId('docs-bar')).toBeTruthy();
        expect(within(body.getByTestId('docs-scroll-scroll')).getByTestId('doc-pill-b')).toBeTruthy();
    });

    it('take the title and their count away only while one whole pill does not fit', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        await measure(400);
        expect(screen.getByTestId('chat-title')).toBeTruthy();
        expect(screen.getByTestId('docs-count')).toBeTruthy();
        expect(lines()).toBe(2);

        await laidOut('chat-body', 200);
        expect(screen.queryByTestId('chat-title')).toBeNull();
        expect(screen.queryByTestId('docs-count')).toBeNull();
        expect(screen.getByTestId('chat-title-unseen').props.accessibilityLabel).toBe('Quarterly planning');
        expect(screen.getByTestId('docs-count-unseen').props.accessibilityLabel).toBeTruthy();
        expect(lines()).toBe(2);

        // The room the title left must not bring it back.
        await laidOut('chat-body', 280);
        expect(screen.queryByTestId('chat-title')).toBeNull();

        await laidOut('chat-body', 400);
        expect(screen.getByTestId('chat-title')).toBeTruthy();
        expect(screen.getByTestId('docs-count')).toBeTruthy();
    });

    it('put each name on one line where two do not fit', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        await measure(100);
        expect(lines()).toBe(1);
        await laidOut('chat-body', 400);
        expect(lines()).toBe(2);
    });

    it('keeps the documents under the header on a wide window at normal text', async () => {
        windowIs(1024, 768, 1);
        await mount();
        expect(within(screen.getByTestId('chat-body')).queryByTestId('docs-bar')).toBeNull();
    });
});
