// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { textOf, walk } from '@/test-support/a11y';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { setCoveredFrames } from '@/platform/windowControls';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { exportChat } from '@/features/share/exportChat';
import { HeaderTagProvider, SheetScope, ThemeProvider, UIProvider, useAppearance } from '@/ui';

import { ChatHeader } from './ChatHeader';
import { KeyboardUpOverride } from './useKeyboardUp';

jest.mock('@/features/nav/ScreenHeader', () => ({
    ScreenHeader: ({ titleNode, end }: { titleNode?: ReactNode; end?: ReactNode }) => (
        <>
            {titleNode}
            {end}
        </>
    ),
}));

jest.mock('@/features/share/exportChat', () => ({ exportChat: jest.fn(() => Promise.resolve()) }));

const SESSION = {
    id: 'chat-1',
    title: 'A chat',
    created_at: '2026-11-14T00:00:00Z',
    updated_at: '2026-11-14T00:00:00Z',
    model: '',
    system_prompt: null,
    message_count: 0,
    document_ids: [],
};

async function mount(onOpenSessionPanel?: () => void, client: ReturnType<typeof createFakeClient> = createFakeClient({ sessions: [SESSION] })) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>{children}</ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<ChatHeader sessionId="chat-1" onOpenSessionPanel={onOpenSessionPanel} />, { wrapper: wrap });
    await screen.findByTestId('private-toggle');
}

describe('ChatHeader export without a PC', () => {
    it('says exporting needs the PC instead of doing nothing', async () => {
        (exportChat as jest.Mock).mockClear();
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={null}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <ChatHeader sessionId="chat-1" />
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await fireEvent.press(await screen.findByTestId('export-chat'));
        expect(await screen.findByText(translator('en')('mobileApp.chat.exportNeedsPc'))).toBeTruthy();
        expect(exportChat).not.toHaveBeenCalled();
    });
});

describe('ChatHeader title', () => {
    it('closes an open rename and discards it when the chat changes', async () => {
        const client = createFakeClient({ sessions: [SESSION, { ...SESSION, id: 'chat-2', title: 'B chat' }] });
        const updateSession = jest.spyOn(client, 'updateSession');
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>{children}</ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        const view = await render(<ChatHeader sessionId="chat-1" />, { wrapper: wrap });
        await fireEvent.press(await screen.findByRole('button', { name: 'Rename A chat' }));
        await fireEvent.changeText(screen.getByTestId('chat-title-input'), 'Renamed by mistake');

        await view.rerender(<ChatHeader sessionId="chat-2" />);

        expect(await screen.findByRole('button', { name: 'Rename B chat' })).toBeTruthy();
        expect(screen.queryByTestId('chat-title-input')).toBeNull();
        expect(updateSession).not.toHaveBeenCalled();
    });


    it('is named by its action and the chat title', async () => {
        await mount();
        const title = await screen.findByRole('button', { name: 'Rename A chat' });
        expect(title).toBe(screen.getByTestId('chat-title'));
    });
});

describe('ChatHeader resource strip', () => {
    afterEach(() => useAppearance.getState().reset());

    it('is hidden on a fresh install', async () => {
        await mount();
        expect(screen.queryByTestId('resources-close')).toBeNull();
        expect(screen.queryByTestId('resources-hidden-note')).toBeNull();
    });

    it('shows when the saved setting is on, and closing it turns the setting off with the note', async () => {
        useAppearance.getState().setShowResources(true);
        await mount();
        await fireEvent.press(await screen.findByTestId('resources-close'));
        expect(useAppearance.getState().showResources).toBe(false);
        expect(screen.queryByTestId('resources-close')).toBeNull();
        expect(screen.getByText(translator('en')('resources.hiddenNote'))).toBeTruthy();
    });

    it('gives the header toggle and the strip close button different names', async () => {
        useAppearance.getState().setShowResources(true);
        await mount();
        expect((await screen.findByTestId('resources-toggle')).props.accessibilityLabel).toBe('Hide resource usage');
        expect(screen.getByTestId('resources-close').props.accessibilityLabel).toBe('Close the resource usage strip');
    });

    it('says the note aloud: a polite live region, and an announcement on iOS', async () => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        announce.mockClear();
        useAppearance.getState().setShowResources(true);
        await mount();
        await fireEvent.press(await screen.findByTestId('resources-close'));
        const text = translator('en')('resources.hiddenNote');
        expect(walk().some((n) => n.props.accessibilityLiveRegion === 'polite' && textOf(n) === text)).toBe(true);
        expect(announce.mock.calls.filter(([m]) => m === text).length).toBe(Platform.OS === 'ios' ? 1 : 0);
        announce.mockRestore();
    });

    it('brings the strip back from the note and from the header toggle', async () => {
        useAppearance.getState().setShowResources(true);
        await mount();
        await fireEvent.press(await screen.findByTestId('resources-close'));
        await fireEvent.press(screen.getByText(translator('en')('resources.show')));
        expect(useAppearance.getState().showResources).toBe(true);
        await fireEvent.press(screen.getByTestId('resources-toggle'));
        expect(useAppearance.getState().showResources).toBe(false);
    });
});

describe('ChatHeader session panel button', () => {
    it('shows only when onOpenSessionPanel is set', async () => {
        await mount();
        expect(screen.queryByTestId('session-panel-toggle')).toBeNull();
    });

    it('shows when onOpenSessionPanel is set', async () => {
        await mount(() => undefined);
        expect(screen.getByTestId('session-panel-toggle')).toBeTruthy();
    });
});

describe('ChatHeader failures keep the PC text off the sentence', () => {
    const t = translator('en');
    const PC_TEXT = 'sqlite: database is locked';
    const DOC = { id: 'd1', filename: 'report.pdf', filepath: '/r/report.pdf', indexing_status: 'complete' };
    const failing = () =>
        ({
            ...createFakeClient({
                sessions: [{ ...SESSION, document_ids: ['d1'] }],
                documents: { documents: [DOC], total: 1, total_chunks: 0, total_size_bytes: 0 },
            } as never),
            toggleSessionPrivate: () => Promise.reject(new GaiaApiError(500, PC_TEXT)),
            detachDocument: () => Promise.reject(new GaiaApiError(500, PC_TEXT)),
        }) as ReturnType<typeof createFakeClient>;

    it('shows a private-mode failure as a reason-free sentence with the PC text as a left-to-right detail', async () => {
        await mount(undefined, failing());
        fireEvent.press(screen.getByTestId('private-toggle'));
        expect(await screen.findByText(t('mobileApp.chat.privateFailedShort'))).toBeTruthy();
        expect(screen.getByRole('button', { name: `Dismiss: ${t('mobileApp.chat.privateFailedShort')}` })).toBeTruthy();
        expect(StyleSheet.flatten(screen.getByText(PC_TEXT).props.style)).toMatchObject({ writingDirection: 'ltr' });
    });

    it('shows a document-removal failure as a reason-free sentence with the PC text as a left-to-right detail', async () => {
        await mount(undefined, failing());
        fireEvent.press(await screen.findByLabelText(t('docsBar.remove', { name: 'report.pdf' })));
        await waitFor(() => expect(screen.getByText(PC_TEXT)).toBeTruthy());
        expect(screen.getByText(/Couldn't remove .*report\.pdf.* from this chat\.$/)).toBeTruthy();
        expect(screen.queryByText(new RegExp(PC_TEXT + '.*chat'))).toBeNull();
        expect(StyleSheet.flatten(screen.getByText(PC_TEXT).props.style)).toMatchObject({ writingDirection: 'ltr' });
    });
});

describe('ChatHeader on a narrow window', () => {
    let saved: ReturnType<typeof Dimensions.get>;
    beforeAll(() => {
        saved = Dimensions.get('window');
    });
    afterEach(() => Dimensions.set({ window: saved }));
    const mountAt = async (width: number, onPanel: () => void = () => undefined) => {
        Dimensions.set({ window: { ...saved, width, height: 667 } });
        const client = createFakeClient({ sessions: [SESSION] });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width, height: 667 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <UIProvider>
                                <SheetScope>
                                    <ChatHeader sessionId="chat-1" onOpenSessionPanel={onPanel} />
                                </SheetScope>
                            </UIProvider>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByTestId('resources-toggle');
    };

    it('below 400 pt keeps two actions and a More button, with Download and the eye in its menu', async () => {
        await mountAt(375);
        expect(screen.getByTestId('resources-toggle')).toBeTruthy();
        expect(screen.getByTestId('session-panel-toggle')).toBeTruthy();
        expect(screen.queryByTestId('private-toggle')).toBeNull();
        expect(screen.queryByTestId('export-chat')).toBeNull();
        expect(screen.getByRole('button', { name: 'More for this chat' })).toBeTruthy();

        await fireEvent.press(screen.getByRole('button', { name: 'More for this chat' }));
        expect(await screen.findByRole('button', { name: translator('en')('composer.privateOn') })).toBeTruthy();
        await fireEvent.press(await screen.findByTestId('export-chat'));
        expect(exportChat).toHaveBeenCalledWith(expect.anything(), 'chat-1', 'A chat');
    });

    it('gives the session panel button\'s place to the unreachable sign, so the title keeps its room', async () => {
        useUnreachableSignStore.setState({ shown: true });
        try {
            const onPanel = jest.fn();
            await mountAt(390, onPanel);
            expect(screen.getByTestId('unreachable-sign')).toBeTruthy();
            expect(screen.queryByTestId('session-panel-toggle')).toBeNull();
            await fireEvent.press(screen.getByTestId('header-more'));
            await fireEvent.press(await screen.findByTestId('session-panel-toggle'));
            expect(onPanel).toHaveBeenCalledTimes(1);
        } finally {
            useUnreachableSignStore.setState({ shown: false });
        }
    });

    it('shows More as busy while an export is pending, after the menu has closed', async () => {
        (exportChat as jest.Mock).mockReturnValueOnce(new Promise(() => undefined));
        await mountAt(375);
        await fireEvent.press(screen.getByTestId('header-more'));
        await fireEvent.press(await screen.findByTestId('export-chat'));
        await waitFor(() => expect(screen.getByTestId('header-more').props.accessibilityState.busy).toBe(true));
    });

    it('at 320 pt keeps only activity and More, with the panel first in the menu', async () => {
        const onPanel = jest.fn();
        await mountAt(320, onPanel);
        expect(screen.getByTestId('resources-toggle')).toBeTruthy();
        expect(screen.getByTestId('header-more')).toBeTruthy();
        expect(screen.queryByTestId('session-panel-toggle')).toBeNull();
        await fireEvent.press(screen.getByTestId('header-more'));
        await fireEvent.press(await screen.findByTestId('session-panel-toggle'));
        expect(onPanel).toHaveBeenCalledTimes(1);
    });

    it('at 430 pt shows the four icons and no More', async () => {
        await mountAt(430);
        for (const id of ['resources-toggle', 'private-toggle', 'export-chat', 'session-panel-toggle']) expect(screen.getByTestId(id)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'More for this chat' })).toBeNull();
    });
});

describe('ChatHeader on its first frames', () => {
    let saved: ReturnType<typeof Dimensions.get>;
    beforeAll(() => {
        saved = Dimensions.get('window');
    });
    afterEach(() => {
        Dimensions.set({ window: saved });
        setCoveredFrames([]);
    });

    const opacity = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID, { includeHiddenElements: true }).props.style).opacity;
    const layOut = async (testID: string, width: number) =>
        fireEvent(screen.getByTestId(testID, { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height: 44 } } });
    const setUp = async (width: number, top: number, client: ReturnType<typeof createFakeClient>) => {
        Dimensions.set({ window: { ...saved, width, height: 844 } });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width, height: 844 }, insets: { top, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <HeaderTagProvider tag={<View />}>{children}</HeaderTagProvider>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        return render(<ChatHeader sessionId="chat-1" />, { wrapper: wrap });
    };
    const DOTS = [{ x: 0, y: 0, width: 54, height: 40 }];

    it('is visible at once on an iPhone, whose status bar and cutout take no width from it', async () => {
        setCoveredFrames([
            { x: 0, y: 0, width: 390, height: 47 },
            { x: 132, y: 11, width: 126, height: 37 },
        ]);
        await setUp(390, 47, createFakeClient({ sessions: [SESSION] }));
        expect(opacity('chat-header-room')).toBe(1);
    });

    it('keeps the buttons it shows while the title loads, holding back only the title', async () => {
        setCoveredFrames(DOTS);
        const client = createFakeClient({ sessions: [SESSION] });
        const load = client.getSession.bind(client);
        let arrive = () => {};
        const gate = new Promise<void>((resolve) => {
            arrive = resolve;
        });
        jest.spyOn(client, 'getSession').mockImplementation(async (...args) => {
            await gate;
            return load(...args);
        });
        await setUp(377, 0, client);
        await layOut('chat-header-room', 180);
        expect(opacity('chat-header-room')).toBe(1);

        await act(async () => arrive());
        await screen.findByTestId('chat-title');
        expect(opacity('chat-header-room')).toBe(1);
        expect(opacity('chat-title-slot')).toBe(0);
        expect(screen.getByTestId('resources-toggle')).toBeTruthy();

        await layOut('chat-title-sample', 30);
        expect(opacity('chat-title-slot')).toBe(1);
    });

    it('stays drawn through a title change and a switch of chats', async () => {
        setCoveredFrames(DOTS);
        const view = await setUp(377, 0, createFakeClient({ sessions: [SESSION, { ...SESSION, id: 'chat-2', title: 'Garden cleanup plan' }] }));
        await screen.findByTestId('chat-title');
        await layOut('chat-header-room', 150);
        await layOut('chat-title-sample', 70);
        expect(screen.queryByTestId('resources-toggle')).toBeNull();

        await view.rerender(<ChatHeader sessionId="chat-2" />);
        expect(opacity('chat-header-room')).toBe(1);
        expect(screen.queryByTestId('resources-toggle')).toBeNull();
        await screen.findByRole('button', { name: 'Rename Garden cleanup plan' });
        expect(opacity('chat-header-room')).toBe(1);
        expect(opacity('chat-title-slot')).toBe(0);
        await layOut('chat-title-sample', 70);
        expect(opacity('chat-title-slot')).toBe(1);
    });
});

describe('ChatHeader with little room for the title', () => {
    const t = translator('en');
    let saved: ReturnType<typeof Dimensions.get>;
    beforeAll(() => {
        saved = Dimensions.get('window');
    });
    afterEach(() => {
        Dimensions.set({ window: saved });
        useAppearance.getState().reset();
        useUnreachableSignStore.setState({ shown: false });
    });

    const layOut = async (testID: string, width: number) =>
        fireEvent(screen.getByTestId(testID, { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height: 44 } } });

    const mountIn = async (room: number, onPanel: () => void = () => undefined) => {
        Dimensions.set({ window: { ...saved, width: 377, height: 800 } });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={createFakeClient({ sessions: [{ ...SESSION, title: 'Garden cleanup plan' }] })}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 377, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <UIProvider>
                                <SheetScope>
                                    <ChatHeader sessionId="chat-1" onOpenSessionPanel={onPanel} />
                                </SheetScope>
                            </UIProvider>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await screen.findByRole('button', { name: 'Rename Garden cleanup plan' });
        await layOut('chat-header-room', room);
        await layOut('chat-title-sample', 70);
    };

    it('keeps an 8 pt gap before the first button', async () => {
        await mountIn(300);
        expect(StyleSheet.flatten(screen.getByTestId('chat-header-room').props.style).gap).toBe(8);
        expect(screen.getByTestId('resources-toggle')).toBeTruthy();
    });

    it('moves activity into More, where it does the same, and keeps the whole title for screen readers', async () => {
        await mountIn(180);
        expect(screen.queryByTestId('resources-toggle')).toBeNull();
        expect(screen.getByTestId('session-panel-toggle')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Rename Garden cleanup plan' })).toBeTruthy();
        await fireEvent.press(screen.getByTestId('header-more'));
        await fireEvent.press(await screen.findByRole('button', { name: t('resources.show') }));
        expect(useAppearance.getState().showResources).toBe(true);
    });

    it('moves the session panel next', async () => {
        const onPanel = jest.fn();
        await mountIn(150, onPanel);
        expect(screen.queryByTestId('session-panel-toggle')).toBeNull();
        await fireEvent.press(screen.getByTestId('header-more'));
        await fireEvent.press(await screen.findByTestId('session-panel-toggle'));
        expect(onPanel).toHaveBeenCalledTimes(1);
    });

    it('drops the drawn title only when even More alone leaves no room, and still says it', async () => {
        await mountIn(90);
        expect(screen.queryByTestId('chat-title')).toBeNull();
        expect(screen.getByTestId('chat-title-unseen').props.accessibilityLabel).toBe('Garden cleanup plan');
    });

    it('leaves the unreachable sign in the header while the rest moves', async () => {
        useUnreachableSignStore.setState({ shown: true });
        await mountIn(150);
        expect(screen.getByTestId('unreachable-sign')).toBeTruthy();
        expect(screen.queryByTestId('resources-toggle')).toBeNull();
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('ChatHeader title at the largest text', () => {
    const saved = Dimensions.get('window');
    beforeAll(() => Dimensions.set({ window: { ...saved, width: 320, height: 568, fontScale: 3 } }));
    afterAll(() => Dimensions.set({ window: saved }));

    it.each([[false, 2], [true, 1]])('with the keyboard up %s it takes at most %s line(s), so the message box keeps its room', async (up, lines) => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={createFakeClient({ sessions: [SESSION] })}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <KeyboardUpOverride.Provider value={up}>
                                <ChatHeader sessionId="chat-1" />
                            </KeyboardUpOverride.Provider>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        expect((await screen.findByText('A chat')).props.numberOfLines).toBe(lines);
    });
});
