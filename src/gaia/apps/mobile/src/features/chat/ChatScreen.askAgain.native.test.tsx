// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { GaiaApiError } from '@/api/errors';
import type { FakeGaiaClient } from '@/api/fake';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { advance, ANSWER, CHAT, fakePc, message, mountChat, QUESTION, quit, type FakePc } from '@/test-support/unsentChat';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { ChatScreen } from './ChatScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const NEXT_STATUS_MS = 31_000;

const open = (client: FakeGaiaClient) => mountChat(client, <ChatScreen sessionId={CHAT} />);
const sendAgain = (text = QUESTION) => screen.queryByLabelText(t('queue.sendAgainAria', { text }));
const contents = (pc: FakePc) => pc.saved.map((m) => m.content);

async function fromSheet(action: 'msg.resend') {
    await fireEvent(screen.getAllByText(QUESTION)[0], 'longPress');
    await advance(1000);
    await fireEvent.press(screen.getByLabelText(t(action)));
    await advance(1000);
}
const askAgain = {
    'Try again': async () => {
        await fireEvent.press(screen.getByLabelText(t('msg.tryAgain')));
        await advance(3000);
    },
    Resend: async () => {
        await fromSheet('msg.resend');
        await advance(3000);
    },
};
const ways = Object.keys(askAgain) as (keyof typeof askAgain)[];

describeNative('asking again when the try fails', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-a.local:4243', pcId: 'pc-a' });
    });
    afterEach(async () => {
        await act(async () => sheetStore.reset());
        await quit();
        jest.useRealTimers();
    });

    it.each(ways)('%s that fails twice and then works leaves one exchange, and says each time the earlier answer is still there', async (way) => {
        const pc = fakePc();
        await open(pc.client);
        pc.fails = true;
        for (const _try of [1, 2]) {
            await askAgain[way]();
            expect(screen.getByText(ANSWER)).toBeTruthy();
            expect(screen.getAllByTestId('earlier-kept')).toHaveLength(1);
            expect(contents(pc)).toEqual([QUESTION, ANSWER, QUESTION, 'The monthly limit was reached.']);
        }
        pc.fails = false;
        await askAgain[way]();
        expect(contents(pc)).toEqual([QUESTION, 'The hours.']);
        expect(screen.getAllByText(QUESTION)).toHaveLength(1);
        expect(screen.queryByText(ANSWER)).toBeNull();
        expect(screen.queryByTestId('earlier-kept')).toBeNull();
    });

    describe('the old exchange comes back', () => {
        it.each(ways)('when %s gets no answer and the chat cannot be read, once', async (way) => {
            const pc = fakePc();
            await open(pc.client);
            pc.fails = true;
            pc.leavesAfterTurn = true;
            await askAgain[way]();
            expect(screen.getByText(ANSWER)).toBeTruthy();
            expect(screen.getAllByText(QUESTION)).toHaveLength(2);
            pc.up = true;
            await advance(NEXT_STATUS_MS);
            expect(screen.getAllByText(ANSWER)).toHaveLength(1);
            expect(screen.getAllByText(QUESTION)).toHaveLength(2);
        });

        it('without the first failed try when the second fails too and the chat cannot be read', async () => {
            const pc = fakePc();
            await open(pc.client);
            pc.fails = true;
            await askAgain['Try again']();
            pc.leavesAfterTurn = true;
            await askAgain['Try again']();
            expect(screen.getAllByText(ANSWER)).toHaveLength(1);
            expect(screen.getAllByText(QUESTION)).toHaveLength(2);
        });

        it('when the PC goes off as it is asked', async () => {
            const pc = fakePc();
            await open(pc.client);
            const read = pc.client.getMessages;
            pc.client.getMessages = async (...args) => {
                const list = await read(...args);
                pc.up = false;
                return list;
            };
            await askAgain['Try again']();
            pc.client.getMessages = read;
            expect(screen.getByText(ANSWER)).toBeTruthy();
            pc.up = true;
            await advance(NEXT_STATUS_MS);
            expect(screen.getAllByText(ANSWER)).toHaveLength(1);
            expect(sendAgain()).toBeTruthy();
        });

        it('when the chat is busy and the PC then goes off', async () => {
            const pc = fakePc();
            await open(pc.client);
            pc.refuseWith = new GaiaApiError(409, 'Busy.');
            pc.client.sendMessage = ((send) => async function* (...args: Parameters<typeof send>) {
                try {
                    yield* send(...args);
                } finally {
                    pc.up = false;
                }
            })(pc.client.sendMessage);
            await askAgain['Try again']();
            expect(screen.getByText(ANSWER)).toBeTruthy();
        });

        it('but not when the new answer arrived', async () => {
            const pc = fakePc();
            await open(pc.client);
            pc.leavesAfterTurn = true;
            await askAgain['Try again']();
            expect(screen.queryByText(ANSWER)).toBeNull();
            expect(screen.getByText('The hours.')).toBeTruthy();
        });
    });
});
