// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import type { Message } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { useDemoStore } from '@/state/demo';
import { atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';
import { lineHeightOf } from '@/ui/text/Text';
import { typeScale } from '@/ui/tokens/type';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { MessageListView } from './MessageList';
import { ranOnNative } from '../nativeFailure';
import { UploadedFileLoaderContext, readUploadedText } from './uploadedFile';
import { UserBubble } from './UserBubble';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const t = translator('en');
type Node = { type: unknown; props: { testID?: string }; parent: unknown };
/** True when the element sits inside the transcript, as every row of the inverted list does. */
function inList(element: Node): boolean {
    for (let node = element as Node | null; node; node = node.parent as typeof node) {
        if (node.type === 'RCTScrollView' && node.props.testID === 'transcript') return true;
    }
    return false;
}
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('empty chat', () => {
    it('draws outside the inverted list, which would flip it', async () => {
        await render(
            <ThemeProvider>
                <MessageListView messages={[]} idle />
            </ThemeProvider>,
        );
        expect(screen.getByText(t('chat.empty.title'))).toBeTruthy();
        expect(screen.getByText(t('chat.empty.hint'))).toBeTruthy();
        expect(inList(screen.getByTestId('chat-empty'))).toBe(false);
    });

    it('scrolls, faded at the cut, when its words are taller than the room', async () => {
        await render(
            <ThemeProvider>
                <MessageListView messages={[]} idle />
            </ThemeProvider>,
        );
        const scroller = screen.getByTestId('chat-empty-room-scroll');
        await fireEvent(scroller, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 375, height: 200 } } });
        await fireEvent(scroller, 'contentSizeChange', 375, 180);
        expect(screen.queryByTestId('chat-empty-room-fade')).toBeNull();
        await fireEvent(scroller, 'contentSizeChange', 375, 420);
        expect(screen.getByTestId('chat-empty-room-fade')).toBeTruthy();
    });

    it('the list check does see a populated list', async () => {
        const row: Message = { id: 2, session_id: 's', role: 'user', content: 'a question', created_at: '2026-12-02T10:00:00Z', rag_sources: null };
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <ThemeProvider>
                    <MessageListView messages={[row]} idle />
                </ThemeProvider>
            </QueryClientProvider>,
        );
        expect(inList(screen.getByText('a question'))).toBe(true);
    });

    it('leaves out the hint for a chat that cannot be continued', async () => {
        await render(
            <ThemeProvider>
                <MessageListView messages={[]} idle readOnly />
            </ThemeProvider>,
        );
        expect(screen.queryByText(t('chat.empty.hint'))).toBeNull();
    });
});

describeNative('a transcript longer than its room', () => {
    afterEach(async () => {
        jest.restoreAllMocks();
        await act(async () => useDemoStore.setState(useDemoStore.getInitialState()));
    });

    it.each([
        ['with the demo note above it', { phase: 'on' as const }, 24 * 3],
        ['once the note is closed', { phase: 'on' as const, introSeen: true }, 24],
        ['outside the demo', {}, 24],
    ])('fades its top edge over a height that fits %s', async (_case, demo, height) => {
        atFontScale(3);
        useDemoStore.setState(demo);
        const row: Message = { id: 2, session_id: 's', role: 'user', content: 'a question', created_at: '2026-12-02T10:00:00Z', rag_sources: null };
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <ThemeProvider>
                    <MessageListView messages={[row]} idle />
                </ThemeProvider>
            </QueryClientProvider>,
        );
        const list = screen.getByTestId('transcript');
        await fireEvent(list, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 108 } } });
        await fireEvent(list, 'contentSizeChange', 320, 900);
        const fade = StyleSheet.flatten(screen.getByTestId('transcript-fade').props.style);
        // A fade with no height of its own is the usual 24 pt.
        expect(fade.height).toBe(height);
    });

    it('fades its top edge over a whole line of large text under documents', async () => {
        atFontScale(3.1);
        useDemoStore.setState({});
        const row: Message = { id: 2, session_id: 's', role: 'user', content: 'a question', created_at: '2026-12-02T10:00:00Z', rag_sources: null };
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <ThemeProvider>
                    <MessageListView messages={[row]} idle underDocs />
                </ThemeProvider>
            </QueryClientProvider>,
        );
        const list = screen.getByTestId('transcript');
        await fireEvent(list, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 120 } } });
        await fireEvent(list, 'contentSizeChange', 320, 900);
        const fade = StyleSheet.flatten(screen.getByTestId('transcript-fade').props.style);
        expect(fade.height).toBe(lineHeightOf(typeScale.body, 'body', false) * 3.1);
    });

    it('fades out under the header while older messages are above, and not at the first one', async () => {
        const row: Message = { id: 2, session_id: 's', role: 'user', content: 'a question', created_at: '2026-12-02T10:00:00Z', rag_sources: null };
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <ThemeProvider>
                    <MessageListView messages={[row]} idle />
                </ThemeProvider>
            </QueryClientProvider>,
        );
        const list = screen.getByTestId('transcript');
        const fade = () => screen.queryByTestId('transcript-fade');
        await fireEvent(list, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 500 } } });
        await fireEvent(list, 'contentSizeChange', 390, 400);
        expect(fade()).toBeNull();
        await fireEvent(list, 'contentSizeChange', 390, 900);
        expect(fade()).toBeTruthy();
        const scrollTo = (y: number) => fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 390, height: 900 }, layoutMeasurement: { width: 390, height: 500 } } });
        await scrollTo(400);
        expect(fade()).toBeNull();
        await scrollTo(200);
        expect(fade()).toBeTruthy();
        // Text also passes under the message box once the newest message is scrolled off.
        const end = () => screen.queryByTestId('transcript-fade-end', { includeHiddenElements: true });
        expect(end()).toBeTruthy();
        await scrollTo(0);
        expect(end()).toBeNull();
    });
});

describeNative('skill mention', () => {
    it('reads as a button with a hint naming what it opens', async () => {
        const message: Message = { id: 3, session_id: 's', role: 'user', content: 'Please run /summarize now', created_at: '2026-12-02T10:00:00Z', rag_sources: null };
        const client = createFakeClient({ skills: { skills: [{ name: 'summarize', description: 'Summarize.', version: '1', tier: null, tools: [], path: '/s' }], invalid: {} } });
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <UserBubble message={message} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        const chip = await screen.findByTestId('skill-mention');
        expect(chip.props.accessibilityRole ?? chip.props.role).toBe('button');
        expect(chip.props.accessibilityHint).toBe(t('mobileApp.plain.skillMention.hint'));
    });
});

describeNative('attached file preview', () => {
    const message: Message = { id: 1, session_id: 's', role: 'user', content: 'Read this\n[notes.txt](/api/files/uploads/notes.txt)', created_at: '2026-12-02T10:00:00Z', rag_sources: null };
    const open = async (loader: () => Promise<{ bytes: Uint8Array; cut: boolean }>) => {
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <ThemeProvider>
                    <UploadedFileLoaderContext.Provider value={loader}>
                        <SheetHost>
                            <UserBubble message={message} />
                        </SheetHost>
                    </UploadedFileLoaderContext.Provider>
                </ThemeProvider>
            </QueryClientProvider>,
        );
        await act(async () => {
            fireEvent.press(screen.getByTestId('user-attachment'));
        });
    };

    it('shows the first part of a text file', async () => {
        await open(async () => ({ bytes: new TextEncoder().encode('hello notes'), cut: true }));
        expect(await screen.findByText('hello notes')).toBeTruthy();
        expect(screen.getByText(t('attachment.cut'))).toBeTruthy();
    });

    it('a failed read stays in the sheet with Try again and never shows the API path', async () => {
        const loader = jest.fn().mockRejectedValueOnce(new Error('PC said no')).mockResolvedValue({ bytes: new TextEncoder().encode('second try'), cut: false });
        await open(loader);
        expect(await screen.findByText(/Couldn.t open/)).toBeTruthy();
        expect(screen.queryByText(/\/api\/files/)).toBeNull();
        await act(async () => {
            fireEvent.press(screen.getByText(t('msg.tryAgain')));
        });
        expect(await screen.findByText('second try')).toBeTruthy();
    });

    it('says a binary file cannot be shown', () => {
        expect(readUploadedText(new Uint8Array([0x25, 0x50, 0x00, 0xff]), false).status).toBe('none');
    });
});

describe('Fast and light suggestion', () => {
    const base = { id: 1, session_id: 's', role: 'assistant', content: 'x', created_at: '', rag_sources: null, failed: true, failure: 'agent_failed' } as Message;
    const native = { ...base, agent_program: 'gaiacpp' } as Message;
    it('applies only to the latest agent failure on gaiacpp, never to a model failure', () => {
        expect(ranOnNative(native, true, false)).toBe(true);
        expect(ranOnNative(native, false, false)).toBe(false);
        expect(ranOnNative(native, true, true)).toBe(false);
        expect(ranOnNative({ ...native, failure: 'model_unavailable' }, true, false)).toBe(false);
        expect(ranOnNative({ ...native, failure: 'model_server_down' }, true, false)).toBe(false);
        expect(ranOnNative({ ...base, agent_program: 'gaiapy' } as Message, true, false)).toBe(false);
    });
});
