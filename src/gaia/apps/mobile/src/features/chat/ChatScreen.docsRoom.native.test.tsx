// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { boxOf, changeAttached, dropAttached } from '@/state/attachments';
import { applyEvent, IDLE_TURN, useChatStreamStore } from '@/state/chatStreams';
import { currentOwner } from '@/state/owner';
import { SCROLL_FADE_WIDTH, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { ChatScreen } from './ChatScreen';
import { KeyboardUpOverride } from './header/useKeyboardUp';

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

// The cap the screen hands the card, which the card's own drawing does not show.
const mockCaps: (number | undefined)[] = [];
jest.mock('./permission/PermissionPrompt', () => {
    const actual = jest.requireActual('./permission/PermissionPrompt');
    const { createElement } = jest.requireActual('react');
    return { ...actual, PermissionPrompt: (props: { maxHeight?: number }) => (mockCaps.push(props.maxHeight), createElement(actual.PermissionPrompt, props)) };
});

/** One line of the message field at normal text. */
const ONE_LINE = Math.max(40, Math.round(16 * 1.4) + 16);
const CHAT = 'chat-1';
const SESSION = { id: CHAT, title: 'Quarterly planning', created_at: '2026-11-14T00:00:00Z', updated_at: '2026-11-14T00:00:00Z', model: '', system_prompt: null, message_count: 0, document_ids: ['a', 'b'] };
const docOf = (id: string) => ({ id, filename: `${id}.pdf`, filepath: `/d/${id}.pdf`, file_size: 10, chunk_count: 1, indexed_at: '2026-11-14T00:00:00Z', indexing_status: 'complete' });

const saved = Dimensions.get('window');
const windowIs = (width: number, height: number, fontScale: number) => Dimensions.set({ window: { ...saved, width, height, fontScale } });
afterEach(() => Dimensions.set({ window: saved }));

// Read at each draw, so `keyboardIs` can move it under a mounted screen.
let keyboard: boolean | null = null;
let redraw = async () => {};
const keyboardIs = async (up: boolean) => {
    keyboard = up;
    await redraw();
};

async function mount(ids = ['a', 'b'], keyboardUp: boolean | null = null) {
    keyboard = keyboardUp;
    const client = createFakeClient({ sessions: [{ ...SESSION, document_ids: ids }], messages: { [CHAT]: [] }, documents: { documents: ids.map(docOf), total: ids.length, total_chunks: ids.length, total_size_bytes: 20 } as never });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>
                            <KeyboardUpOverride.Provider value={keyboard}>{children}</KeyboardUpOverride.Provider>
                        </SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    const view = await render(<ChatScreen sessionId={CHAT} />, { wrapper: wrap });
    redraw = async () => view.rerender(<ChatScreen sessionId={CHAT} />);
    if (ids.length) await screen.findByTestId('docs-bar');
    await screen.findByTestId('chat-title');
    return client;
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

const asked = { type: 'permission_request', tool: 'run_shell_command', confirm_id: 'c1', timeout_seconds: 600, args: { command: 'ls' }, always_scope: 'run_shell_command:ls' };
const cardArrives = (id = 'c1') => act(async () => useChatStreamStore.setState({ turns: { [CHAT]: applyEvent({ ...IDLE_TURN, status: 'streaming' }, { ...asked, confirm_id: id } as never) }, resolved: {} }));
const cardLeaves = () => act(async () => useChatStreamStore.setState({ turns: {}, resolved: {} }));
const files = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, key: `c${i}`, name: `c${i}.pdf`, uri: '', isImage: false, isMedia: false, status: 'uploaded' as const, serverUrl: `/f/c${i}` }));
const styleOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);

describe('while an approval card waits', () => {
    afterEach(cardLeaves);

    const filled = async (n: number, keyboardUp: boolean | null = null) => {
        const box = boxOf(currentOwner(), CHAT);
        changeAttached(box, () => files(n));
        windowIs(390, 844, 1);
        await mount([], keyboardUp);
        const all = n * 54 - 4;
        await laidOut('screen-room', 600);
        await laidOut('composer-chip-c0', 50);
        await laidOut('composer-chips-list', all);
        await laidOut('composer-chips-box', all);
        await laidOut('composer-text', 50);
        await laidOut('composer', all + 142);
        const cap = () => styleOf('composer-chips').maxHeight;
        await waitFor(() => expect(cap()).toBe(600 - 92 - 50));
        return { box, cap };
    };
    const add = async (box: ReturnType<typeof boxOf>, n: number) => {
        await act(async () => changeAttached(box, () => files(n)));
        await laidOut('composer-chips-list', n * 54 - 4);
    };

    it.each([1, 5])('the files not yet sent keep the height they had with %s, however many are added', async (n) => {
        const { box, cap } = await filled(n);
        await cardArrives();
        expect(cap()).toBe(n * 54 - 4);
        await add(box, 7);
        expect(cap()).toBe(n * 54 - 4);
        await cardLeaves();
        expect(cap()).toBe(600 - 92 - 50);
        dropAttached(box);
    });

    it('the files not yet sent show one whole file under the keyboard', async () => {
        const { box, cap } = await filled(5, true);
        await cardArrives();
        expect(cap()).toBe(50 + SCROLL_FADE_WIDTH);
        await add(box, 7);
        expect(cap()).toBe(50 + SCROLL_FADE_WIDTH);
        dropAttached(box);
    });

    it.each([false, true])('files, documents and title keep their size, and Allow waits again only if the card’s place changes (%s)', async (moves) => {
        const box = boxOf(currentOwner(), CHAT);
        changeAttached(box, () => files(2));
        windowIs(320, 568, 3.1);
        const client = await mount(['a', 'b'], false);
        await measure(400);
        await laidOut('screen-room', 400);
        await laidOut('composer-chip-c0', 50);
        await laidOut('composer-chips-list', 104);
        await laidOut('composer-chips-box', 104);
        // One line of the field at the largest text it takes.
        await laidOut('composer-text', 60);
        await laidOut('composer', 256);
        await laidOut('chat-body', 480);
        const sent = jest.spyOn(client, 'confirmTool');
        const sizes = () => ({ title: !!screen.queryByTestId('chat-title'), docs: styleOf('docs-bar').maxHeight, files: screen.getByTestId('composer-chips').props.style });
        await waitFor(() => expect(StyleSheet.flatten(sizes().files).maxHeight).toBeGreaterThan(0));
        const drawn = () => Math.min(104, StyleSheet.flatten(sizes().files).maxHeight as number);
        const before = { ...sizes(), files: drawn() };
        await cardArrives();
        expect({ ...sizes(), files: drawn() }).toEqual(before);
        await act(() => new Promise((done) => setTimeout(done, APPROVAL_ARM_MS + 100)));
        if (moves) await laidOut('chat-footer', 500);
        await fireEvent.press(screen.getByTestId('perm-allow', { includeHiddenElements: true }));
        expect(!!screen.queryByTestId('perm-arming-wait', { includeHiddenElements: true })).toBe(moves);
        if (moves) {
            expect(sent).not.toHaveBeenCalled();
            await act(() => new Promise((done) => setTimeout(done, APPROVAL_ARM_MS + 100)));
            await fireEvent.press(screen.getByTestId('perm-allow', { includeHiddenElements: true }));
        }
        await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
        expect(sent).toHaveBeenCalledWith(expect.objectContaining({ approved: true }));
        dropAttached(box);
    });

    it('an error from removing a document is taken out of the card’s room', async () => {
        windowIs(320, 568, 3.1);
        const client = await mount(['a', 'b'], false);
        jest.spyOn(client, 'detachDocument').mockRejectedValue(new Error('gone'));
        await laidOut('screen-room', 900);
        await measure(700);
        await cardArrives();
        const before = mockCaps.at(-1)!;
        await fireEvent.press(within(screen.getByTestId('doc-pill-a')).getByRole('button'));
        await screen.findByTestId('chat-docs-error');
        await laidOut('chat-docs-error', 120);
        expect(mockCaps.at(-1)).toBe(before - 120);
    });

    const normalText = async () => {
        windowIs(390, 844, 1);
        await mount(['a', 'b'], false);
        await laidOut('screen-room', 900);
        await laidOut('docs-count', 20);
        await laidOut('docs-pills', 92);
        await laidOut('doc-pill-a', 44);
        await laidOut('chat-body', 600);
    };

    it('documents capped with nothing stepped aside keep their cap and space', async () => {
        await normalText();
        const before = styleOf('docs-bar');
        expect(before).toMatchObject({ maxHeight: expect.any(Number), marginBottom: 8 });
        await cardArrives();
        expect(styleOf('docs-bar')).toMatchObject({ maxHeight: before.maxHeight, marginBottom: before.marginBottom });
    });

    it('the space under the documents is taken out of the card’s room', async () => {
        await normalText();
        await cardArrives();
        // The screen's room, less the documents, the space under them and the transcript's point.
        expect(mockCaps.at(-1)).toBe(900 - (8 + 24 + 92) - 8 - 1);
    });

    it('a body a card squeezed is not what the next card is decided on', async () => {
        windowIs(320, 568, 3.1);
        await mount(['a', 'b'], false);
        await measure(700);
        await cardArrives();
        await laidOut('chat-body', 100);
        await cardLeaves();
        // No layout: the body may be as tall as it was before the card, and then none comes.
        await act(() => new Promise((done) => setTimeout(done, 40)));
        await cardArrives('c2');
        await act(() => new Promise((done) => setTimeout(done, 200)));
        expect(screen.getByTestId('chat-title')).toBeTruthy();
        expect(screen.getByTestId('docs-count')).toBeTruthy();
    });

    it.each([
        ['added under the card', false],
        ['there when the chat opened', true],
    ])('files %s take no more than the box has, and the text only what is left', async (_, early) => {
        const box = boxOf(currentOwner(), CHAT);
        windowIs(390, 844, 1);
        if (early) changeAttached(box, () => files(5));
        await mount([], false);
        await cardArrives();
        await laidOut('screen-room', 420);
        if (!early) await act(async () => changeAttached(box, () => files(10)));
        const all = (early ? 5 : 10) * 54 - 4;
        await laidOut('composer-chip-c0', 50);
        await laidOut('composer-chips-list', all);
        await laidOut('composer-chips-box', all);
        await laidOut('composer-text', 50);
        await laidOut('composer', all + 142);
        // The box's 420 less its 92 of frame and buttons and 50 of text.
        // The box's 420 less its 92 of frame and buttons and one line of text.
        const taken = Math.min(all, 420 - 92 - ONE_LINE);
        await waitFor(() => expect(styleOf('composer-chips').maxHeight).toBe(taken));
        expect(styleOf('composer-input').maxHeight).toBe(420 - 92 - taken);
        dropAttached(box);
    });

    /** The composer's frame, the files' own heights and the draft's, as a device would report them. */
    interface Sizes { frame: number; one: number; want: number }
    const WHOLE: Sizes = { frame: 92, one: 50, want: 150 };

    /** Lays out what the last caps allow, round after round, as the device would, and returns the heights it settles at. */
    async function settle(n: number, { frame, one, want }: Sizes, from = { chips: 250, text: 150 }) {
        const all = n ? n * one + (n - 1) * 4 : 0;
        if (n) {
            await laidOut('composer-chip-c0', one);
            await laidOut('composer-chips-list', all);
        }
        const seen: { chips: number; text: number }[] = [];
        let { chips, text } = from;
        for (let round = 0; round < 8; round += 1) {
            chips = n ? Math.min(all, chips) : 0;
            if (n) await laidOut('composer-chips-box', chips);
            await laidOut('composer-text', text);
            await laidOut('composer', frame + chips + text);
            await act(() => new Promise((done) => setTimeout(done, 50)));
            chips = n ? Math.min(all, styleOf('composer-chips').maxHeight as number) : 0;
            text = Math.min(want, (styleOf('composer-input').maxHeight as number | undefined) ?? want);
            seen.push({ chips, text });
        }
        expect(seen.slice(3)).toEqual(Array(5).fill(seen[7]));
        return seen[7]!;
    }

    it.each([
        ['no card', 432, 10, 1, WHOLE],
        ['a card, keyboard down', 432, 10, 1, WHOLE],
        ['a card, keyboard down', 420, 5, 1, WHOLE],
        ['a card, keyboard up', 432, 10, 1, WHOLE],
        // Heights in thirds of a point, at a text size whose line is 45.
        ['a card, keyboard down', 314, 2, 1.29, { frame: 127, one: 206 / 3, want: 178 / 3 }, 3],
    ])('files and a draft of several lines settle with %s in %s points (%s files)', async (state, room, n, scale, sizes, before = 0) => {
        const box = boxOf(currentOwner(), CHAT);
        windowIs(390, 844, scale);
        await mount([], state === 'a card, keyboard up');
        if (state !== 'no card') await cardArrives();
        await laidOut('screen-room', room);
        if (before) {
            // More files there first, so the height the card holds is more than the ones left take.
            await act(async () => changeAttached(box, () => files(before)));
            const all = before * sizes.one + (before - 1) * 4;
            await laidOut('composer-chip-c0', sizes.one);
            await laidOut('composer-chips-list', all);
            await laidOut('composer-chips-box', all);
            await laidOut('composer-text', sizes.want);
            await laidOut('composer', sizes.frame + all + sizes.want);
            await act(() => new Promise((done) => setTimeout(done, 50)));
        }
        await act(async () => changeAttached(box, () => files(n)));
        const { chips, text } = await settle(n, sizes, { chips: 250, text: sizes.want });
        // Within the room, where the room holds the frame, a file and a line.
        expect(sizes.frame + chips + text).toBeLessThanOrEqual(room + 1);
        dropAttached(box);
    });

    it('settle again as the keyboard goes down under a card and the files are removed', async () => {
        const box = boxOf(currentOwner(), CHAT);
        windowIs(390, 844, 1);
        await mount([], true);
        await cardArrives();
        await laidOut('screen-room', 432);
        await act(async () => changeAttached(box, () => files(5)));
        const up = await settle(5, WHOLE);
        expect(up.chips).toBe(50 + SCROLL_FADE_WIDTH);
        await keyboardIs(false);
        const down = await settle(5, WHOLE, up);
        expect(WHOLE.frame + down.chips + down.text).toBeLessThanOrEqual(432);
        await act(async () => changeAttached(box, () => []));
        const none = await settle(0, WHOLE, down);
        expect(none.text).toBe(150);
        dropAttached(box);
    });

    it('the chat takes the body’s height from under a card when no layout follows it', async () => {
        windowIs(320, 568, 3.1);
        await mount(['a', 'b'], true);
        await measure(150);
        expect(screen.queryByTestId('docs-count')).toBeNull();
        await cardArrives();
        await keyboardIs(false);
        // The card takes no room of its own, so this is the body's height with and without it.
        await laidOut('chat-body', 700);
        await cardLeaves();
        await act(() => new Promise((done) => setTimeout(done, 200)));
        expect(screen.getByTestId('docs-count')).toBeTruthy();
        expect(screen.getByTestId('chat-title')).toBeTruthy();
    });

    it('the title and documents that stepped aside stay as they were', async () => {
        windowIs(320, 568, 3.1);
        await mount();
        await measure(400);
        await laidOut('chat-body', 480);
        const before = styleOf('docs-bar');
        expect(before.maxHeight).toBeGreaterThan(0);
        await cardArrives();
        // No layout is sent after the card: this is the one it arrives in.
        expect(screen.getByTestId('perm-card')).toBeTruthy();
        expect(screen.queryByTestId('chat-title')).toBeNull();
        expect(styleOf('docs-bar').maxHeight).toBe(before.maxHeight);
        expect(styleOf('docs-bar').marginBottom).toBe(before.marginBottom);
    });

    it('the title steps aside for a card under the keyboard at large text', async () => {
        windowIs(320, 568, 3.1);
        await mount([], true);
        await laidOut('chat-title-room', 62);
        expect(screen.getByTestId('chat-title')).toBeTruthy();
        await cardArrives();
        expect(screen.queryByTestId('chat-title')).toBeNull();
        expect(screen.getByTestId('chat-title-unseen').props.accessibilityLabel).toBe('Quarterly planning');
        await cardLeaves();
        expect(screen.getByTestId('chat-title')).toBeTruthy();
    });

    it('the title stays for a card with the keyboard down', async () => {
        windowIs(320, 568, 3.1);
        await mount([], false);
        await laidOut('chat-title-room', 62);
        await cardArrives();
        expect(screen.getByTestId('chat-title')).toBeTruthy();
    });

    it('an early tap on Allow is answered on screen', async () => {
        windowIs(390, 844, 1);
        await mount([]);
        await cardArrives();
        await fireEvent.press(screen.getByTestId('perm-allow', { includeHiddenElements: true }));
        expect(screen.getByTestId('perm-card')).toBeTruthy();
        expect(screen.getByTestId('perm-arming-wait', { includeHiddenElements: true })).toBeTruthy();
    });
});
