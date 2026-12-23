// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { createFakeClient } from '@/api/fake';
import type { Message } from '@/api/client.types';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { MessageActionsContext } from './MessageActionsContext';
import { UserBubble } from './UserBubble';

afterEach(() => act(() => sheetStore.reset()));

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const t = translator('en');
const message = (id: number): Message => ({
    id,
    session_id: 's',
    role: 'user',
    content: `Question ${id}`,
    created_at: '2026-11-13T14:05:09Z',
    rag_sources: null,
});

const client = createFakeClient({ messages: { s: [message(1), message(2)] } });
const send = jest.fn(() => true);

function tree(msg: Message, latest: boolean, busy: boolean): ReactElement {
    return (
        <QueryClientProvider client={new QueryClient()}>
            <GaiaClientProvider client={client}>
                <ThemeProvider>
                    <SheetHost>
                        <MessageActionsContext.Provider value={{ send, busy }}>
                            <UserBubble message={msg} context={{ laterTurns: 0, latest }} />
                        </MessageActionsContext.Provider>
                    </SheetHost>
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

async function openActions(msg: Message) {
    await fireEvent(screen.getByText(msg.content), 'longPress');
}

describe('Delete and Resend while the reply to a message runs', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        send.mockClear();
        client.deletedOne.length = 0;
    });
    afterEach(() => jest.useRealTimers());

    it.each([
        { label: 'msg.delete', line: 'msg.deleteWhileReplying' },
        { label: 'msg.resend', line: 'msg.resendWhileReplying' },
    ] as const)('$label shows its line and neither acts nor asks', async ({ label, line }) => {
        await render(tree(message(2), true, true));
        await openActions(message(2));
        await fireEvent.press(screen.getByLabelText(t(label)));
        expect(await screen.findByText(t(line))).toBeTruthy();
        expect(client.deletedOne).toEqual([]);
        expect(client.deleted).toEqual([]);
        expect(send).not.toHaveBeenCalled();
        expect(screen.queryByText(t('mobileApp.msg.deleteTitle'))).toBeNull();
    });

    it('drops the line after 5 s', async () => {
        await render(tree(message(2), true, true));
        await openActions(message(2));
        await fireEvent.press(screen.getByLabelText(t('msg.delete')));
        expect(await screen.findByTestId('reply-hint')).toBeTruthy();
        await act(async () => void (await jest.advanceTimersByTimeAsync(5100)));
        expect(screen.queryByTestId('reply-hint')).toBeNull();
    });

    it('drops the line when the reply ends', async () => {
        const view = await render(tree(message(2), true, true));
        await openActions(message(2));
        await fireEvent.press(screen.getByLabelText(t('msg.resend')));
        expect(await screen.findByTestId('reply-hint')).toBeTruthy();
        await view.rerender(tree(message(2), true, false));
        expect(screen.queryByTestId('reply-hint')).toBeNull();
    });

    it.each([
        { label: 'msg.delete', line: 'msg.deleteWhileReplying' },
        { label: 'msg.resend', line: 'msg.resendWhileReplying' },
    ] as const)('$label on a message the reply is not answering shows its line and does not act', async ({ label, line }) => {
        await render(tree(message(1), false, true));
        await openActions(message(1));
        await fireEvent.press(screen.getByLabelText(t(label)));
        expect(await screen.findByText(t(line))).toBeTruthy();
        expect(screen.queryByText(t('mobileApp.msg.deleteTitle'))).toBeNull();
        expect(client.deletedOne).toEqual([]);
        expect(client.deleted).toEqual([]);
        expect(send).not.toHaveBeenCalled();
    });

    it("Edit on another message opens the editor, and its Send shows the wait line and sends nothing", async () => {
        await render(tree(message(1), false, true));
        await openActions(message(1));
        await fireEvent.press(screen.getByLabelText(t('msg.edit')));
        await fireEvent.changeText(screen.getByLabelText(t('msg.editLabel')), 'Changed');
        await fireEvent.press(screen.getByLabelText(t('msg.editSend')));
        expect(await screen.findByText(t('msg.resendWhileReplying'))).toBeTruthy();
        expect(client.deleted).toEqual([]);
        expect(send).not.toHaveBeenCalled();
    });

    it('no menu item disappears when a reply starts', async () => {
        const labels = ['msg.edit', 'msg.resend', 'msg.copy', 'msg.delete'] as const;
        for (const busy of [false, true]) {
            const view = await render(tree(message(1), false, busy));
            await openActions(message(1));
            for (const label of labels) expect(screen.getByLabelText(t(label))).toBeTruthy();
            await view.unmount();
            await act(() => sheetStore.reset());
        }
    });
});
