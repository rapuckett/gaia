// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { GaiaApiError } from '@/api/errors';
import { translator } from '@/i18n/useT';
import { advance, CHAT, fakePc, mountChat, quit, TEXT, type } from '@/test-support/unsentChat';

import { ChatScreen } from './ChatScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
/** Long enough for the status check to fail or recover at its slowest pace. */
const NEXT_STATUS_MS = 31_000;

const sendAgain = () => screen.queryByLabelText(t('queue.sendAgainAria', { text: TEXT }));

describeNative('a message sent while the PC is off', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(async () => {
        await quit();
        jest.useRealTimers();
    });

    async function sendWithPcOff() {
        const pc = fakePc();
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        expect(screen.getByText('The costs.')).toBeTruthy();
        pc.up = false;
        await type(TEXT);
        return pc;
    }

    it('stays in the chat under the earlier messages, says the phone cannot tell yet, and offers no second send', async () => {
        await sendWithPcOff();
        for (const wait of [0, NEXT_STATUS_MS]) {
            await advance(wait);
            expect(screen.getByText('The costs.')).toBeTruthy();
            expect(screen.getAllByText(TEXT)).toHaveLength(1);
            expect(screen.getByTestId('send-undecided')).toBeTruthy();
            expect(sendAgain()).toBeNull();
            expect(screen.queryByTestId('try-again')).toBeNull();
        }
    });

    it('is offered again without a tap once the PC is back and does not have it, and goes out once when asked', async () => {
        const pc = await sendWithPcOff();
        await advance(NEXT_STATUS_MS);
        pc.up = true;
        await advance(NEXT_STATUS_MS);
        expect(screen.getByText('The costs.')).toBeTruthy();
        expect(screen.queryByTestId('send-undecided')).toBeNull();
        expect(pc.client.sent).toHaveLength(1);
        await fireEvent.press(sendAgain()!);
        await advance(10_000);
        expect(pc.client.sent).toHaveLength(2);
        expect(screen.getAllByText(TEXT)).toHaveLength(1);
        expect(screen.getByText('The hours.')).toBeTruthy();
        expect(sendAgain()).toBeNull();
    });

    it('shows once with its answer, and no Send again, when the PC did get it', async () => {
        const pc = fakePc();
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        pc.up = false;
        pc.takesSilently = true;
        await type(TEXT);
        await advance(NEXT_STATUS_MS);
        pc.up = true;
        await advance(NEXT_STATUS_MS);
        expect(screen.getAllByText(TEXT)).toHaveLength(1);
        expect(screen.getByText('The hours.')).toBeTruthy();
        expect(sendAgain()).toBeNull();
        expect(screen.queryByTestId('send-undecided')).toBeNull();
        expect(screen.queryByTestId('reply-error')).toBeNull();
        expect(pc.client.sent).toHaveLength(1);
    });

    it('is undecided again when Send again fails too', async () => {
        const pc = await sendWithPcOff();
        pc.up = true;
        await advance(NEXT_STATUS_MS);
        pc.up = false;
        pc.takesSilently = true;
        await fireEvent.press(sendAgain()!);
        await advance(10);
        expect(sendAgain()).toBeNull();
        expect(screen.getAllByText(TEXT)).toHaveLength(1);
        expect(screen.getByTestId('send-undecided')).toBeTruthy();
        await advance(NEXT_STATUS_MS);
        pc.up = true;
        await advance(NEXT_STATUS_MS);
        expect(sendAgain()).toBeNull();
        expect(screen.getAllByText(TEXT)).toHaveLength(1);
        expect(pc.client.sent).toHaveLength(2);
    });

    it('is Not sent at once, with Send again, when the PC refuses it', async () => {
        const pc = fakePc();
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        pc.refuseWith = new GaiaApiError(403, 'Not allowed from a phone.');
        await type(TEXT);
        expect(sendAgain()).toBeTruthy();
        expect(screen.getByText('Not allowed from a phone.')).toBeTruthy();
        expect(screen.queryByTestId('send-undecided')).toBeNull();
        expect(screen.getByText('The costs.')).toBeTruthy();
    });

    describe('with the same text already in the chat', () => {
        /** The chat, whose latest question on the PC is the text itself, opened for the first time while the PC is off. */
        async function openedWithPcOff() {
            const pc = fakePc();
            pc.saved.push({ ...pc.saved[0]!, id: 3, content: TEXT }, { ...pc.saved[1]!, id: 4, content: 'The rent.' });
            pc.up = false;
            await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
            return pc;
        }

        it.each([false, true])('comes back as Not sent with a word of caution when the chat had never loaded (the PC got it: %s)', async (takesSilently) => {
            const pc = await openedWithPcOff();
            pc.takesSilently = takesSilently;
            await type(TEXT);
            expect(screen.getAllByText(TEXT)).toHaveLength(1);
            await advance(NEXT_STATUS_MS);
            pc.up = true;
            await advance(NEXT_STATUS_MS);
            expect(screen.getByText('The rent.')).toBeTruthy();
            expect(sendAgain()).toBeTruthy();
            expect(screen.getByText(/already has a message with this text/)).toBeTruthy();
            expect(pc.client.sent).toHaveLength(1);
        });

        it('keeps the second of two equal messages when the PC got only the first', async () => {
            const pc = fakePc();
            await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
            pc.up = false;
            pc.takesSilently = true;
            await type(TEXT);
            pc.takesSilently = false;
            await type(TEXT);
            await advance(NEXT_STATUS_MS);
            pc.up = true;
            await advance(NEXT_STATUS_MS);
            expect(screen.getAllByLabelText(t('queue.sendAgainAria', { text: TEXT }))).toHaveLength(1);
            expect(screen.getAllByText(TEXT)).toHaveLength(2);
            expect(pc.client.sent).toHaveLength(2);
        });
    });

    it('still shows the full-screen error for a chat with nothing to show, which clears by itself', async () => {
        const pc = fakePc();
        pc.up = false;
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        expect(screen.getByText(t('mobileApp.error.network'))).toBeTruthy();
        pc.up = true;
        await advance(NEXT_STATUS_MS);
        expect(screen.getByText('The costs.')).toBeTruthy();
    });
});
