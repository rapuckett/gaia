// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { RETRY_LOOK_LIMIT_MS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import type { FakeGaiaClient } from '@/api/fake';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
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
const EDITED = 'What does the first file cost?';

const open = (client: FakeGaiaClient) => mountChat(client, <ChatScreen sessionId={CHAT} />);
const sendAgain = (text = QUESTION) => screen.queryByLabelText(t('queue.sendAgainAria', { text }));
const contents = (pc: FakePc) => pc.saved.map((m) => m.content);
const replaced = (pc: FakePc) => pc.client.sent.map((s) => s.replaceFrom);

async function fromSheet(action: 'msg.resend' | 'msg.edit') {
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

    async function kept(way: keyof typeof askAgain, refusal: Error) {
        const pc = fakePc();
        await open(pc.client);
        pc.refuseWith = refusal;
        await askAgain[way]();
        expect(replaced(pc)[0]).toBe(1);
        return pc;
    }

    describe('the kept question still replaces the old one', () => {
        it.each(ways)('when the queue sends it by itself after %s found the chat busy', async (way) => {
            const pc = await kept(way, new GaiaApiError(409, 'Busy.'));
            pc.refuseWith = null;
            await advance(10_000);
            expect(replaced(pc).at(-1)).toBe(1);
            expect(contents(pc)).toEqual([QUESTION, 'The hours.']);
            expect(screen.getAllByText(QUESTION)).toHaveLength(1);
        });

        it.each(ways)('with Send again after %s failed', async (way) => {
            const pc = await kept(way, new GaiaApiError(500, 'No.'));
            pc.refuseWith = null;
            await fireEvent.press(sendAgain()!);
            await advance(5000);
            expect(replaced(pc)).toEqual([1, 1]);
            expect(contents(pc)).toEqual([QUESTION, 'The hours.']);
        });

        it('after an edit', async () => {
            const pc = fakePc();
            await open(pc.client);
            pc.refuseWith = new GaiaApiError(500, 'No.');
            await fromSheet('msg.edit');
            await fireEvent.changeText(screen.getByDisplayValue(QUESTION), EDITED);
            await fireEvent.press(screen.getAllByLabelText(t('msg.editSend')).find((b) => b.props.testID !== 'composer-send')!);
            await advance(3000);
            pc.refuseWith = null;
            await fireEvent.press(sendAgain(EDITED)!);
            await advance(5000);
            expect(replaced(pc)).toEqual([1, 1]);
            expect(contents(pc)).toEqual([EDITED, 'The hours.']);
        });

        it('after quitting with it Not sent', async () => {
            const pc = await kept('Try again', new GaiaApiError(500, 'No.'));
            await quit();
            pc.refuseWith = null;
            await open(pc.client);
            await advance(5000);
            expect(pc.client.sent).toHaveLength(1);
            await fireEvent.press(sendAgain()!);
            await advance(5000);
            expect(replaced(pc)).toEqual([1, 1]);
            expect(contents(pc)).toEqual([QUESTION, 'The hours.']);
        });

        it.each(ways)('after quitting while %s waits for a busy chat', async (way) => {
            const pc = await kept(way, new GaiaApiError(409, 'Busy.'));
            await quit();
            const before = pc.client.sent.length;
            pc.refuseWith = null;
            await open(pc.client);
            await advance(5000);
            expect(pc.client.sent).toHaveLength(before);
            await fireEvent.press(sendAgain()!);
            await advance(5000);
            expect(pc.client.sent).toHaveLength(before + 1);
            expect(replaced(pc).at(-1)).toBe(1);
        });

        it('after quitting before the PC said whether it had it', async () => {
            const pc = fakePc();
            await open(pc.client);
            const read = pc.client.getMessages;
            pc.client.getMessages = async (...args) => {
                const list = await read(...args);
                pc.up = false;
                return list;
            };
            await askAgain['Try again']();
            expect(replaced(pc)).toEqual([1]);
            await quit();
            pc.client.getMessages = read;
            pc.up = true;
            await open(pc.client);
            await advance(5000);
            await fireEvent.press(sendAgain()!);
            await advance(5000);
            expect(replaced(pc)).toEqual([1, 1]);
            expect(contents(pc)).toEqual([QUESTION, 'The hours.']);
        });
    });

    describe('the kept question is sent as a new message', () => {
        it('when the chat went on since', async () => {
            const pc = await kept('Try again', new GaiaApiError(500, 'No.'));
            pc.refuseWith = null;
            pc.saved.push(message(11, 'user', 'Asked on the PC'), message(12, 'assistant', 'Answered on the PC'));
            await fireEvent.press(sendAgain()!);
            await advance(5000);
            expect(replaced(pc)).toEqual([1, undefined]);
            expect(contents(pc)).toEqual([QUESTION, ANSWER, 'Asked on the PC', 'Answered on the PC', QUESTION, 'The hours.']);
        });

        it('when its question has a new answer this phone has not shown', async () => {
            const pc = await kept('Try again', new GaiaApiError(500, 'No.'));
            pc.refuseWith = null;
            pc.saved.splice(1, 1, message(12, 'assistant', 'Answered on the PC'));
            await fireEvent.press(sendAgain()!);
            await advance(5000);
            expect(replaced(pc)).toEqual([1, undefined]);
            expect(contents(pc)).toContain('Answered on the PC');
        });

        it('when its question was deleted', async () => {
            const pc = await kept('Try again', new GaiaApiError(500, 'No.'));
            pc.refuseWith = null;
            pc.saved.splice(0, 2);
            await fireEvent.press(sendAgain()!);
            await advance(5000);
            expect(replaced(pc)).toEqual([1, undefined]);
            expect(contents(pc)).toEqual([QUESTION, 'The hours.']);
        });
    });

    describe('a Try again that waits for a busy PC', () => {
        const waiting = () => (useComposerQueueStore.getState().byChat[CHAT] ?? []).filter((m) => m.state === 'queued');

        it('goes out once when tapped again while the PC is still busy', async () => {
            const pc = await kept('Try again', new GaiaApiError(409, 'Busy.'));
            await askAgain['Try again']();
            expect(waiting()).toHaveLength(1);
            pc.refuseWith = null;
            await advance(20_000);
            expect(contents(pc)).toEqual([QUESTION, 'The hours.']);
            expect(waiting()).toEqual([]);
            const sent = pc.client.sent.length;
            await advance(20_000);
            expect(pc.client.sent).toHaveLength(sent);
        });

        it('goes out once when tapped again as the PC gets free', async () => {
            const pc = await kept('Try again', new GaiaApiError(409, 'Busy.'));
            const before = pc.client.sent.length;
            pc.refuseWith = null;
            await fireEvent.press(screen.getByLabelText(t('msg.tryAgain')));
            await advance(20_000);
            expect(pc.client.sent).toHaveLength(before + 1);
            expect(contents(pc)).toEqual([QUESTION, 'The hours.']);
            expect(waiting()).toEqual([]);
        });

        it('does not go out once its question is answered on the PC, and shows that answer', async () => {
            const pc = await kept('Try again', new GaiaApiError(409, 'Busy.'));
            const before = pc.client.sent.length;
            pc.saved.splice(0, 2, message(11, 'user', QUESTION), message(12, 'assistant', 'Answered on the PC'));
            pc.refuseWith = null;
            await advance(20_000);
            expect(pc.client.sent).toHaveLength(before);
            expect(screen.getByText('Answered on the PC')).toBeTruthy();
            expect(useComposerQueueStore.getState().byChat[CHAT] ?? []).toEqual([]);
        });

        it('shows as Not sent, and sends nothing, when the PC does not answer the check in 20 seconds', async () => {
            const pc = await kept('Try again', new GaiaApiError(409, 'Busy.'));
            const before = pc.client.sent.length;
            const answers = pc.client.getActiveRuns;
            pc.client.getActiveRuns = () => new Promise<never>(() => {});
            pc.refuseWith = null;
            await advance(RETRY_LOOK_LIMIT_MS + 10_000);
            expect(pc.client.sent).toHaveLength(before);
            expect(contents(pc)).toEqual([QUESTION, ANSWER]);
            expect(waiting()).toEqual([]);
            pc.client.getActiveRuns = answers;
            await fireEvent.press(sendAgain()!);
            await advance(5000);
            expect(replaced(pc).slice(before)).toEqual([1]);
            expect(contents(pc)).toEqual([QUESTION, 'The hours.']);
        });

        it('stays Not sent, with its reason, once the chat went on', async () => {
            const pc = await kept('Try again', new GaiaApiError(409, 'Busy.'));
            const before = pc.client.sent.length;
            pc.saved.push(message(11, 'user', 'Asked on the PC'), message(12, 'assistant', 'Answered on the PC'));
            pc.refuseWith = null;
            await advance(20_000);
            expect(pc.client.sent).toHaveLength(before);
            expect(screen.getByText(t('chatError.resendStale'))).toBeTruthy();
            expect(sendAgain()).toBeTruthy();
        });
    });

    it('sends nothing while the chat cannot be read, and still replaces the question after that', async () => {
        const pc = await kept('Try again', new GaiaApiError(500, 'No.'));
        pc.refuseWith = null;
        pc.up = false;
        await fireEvent.press(sendAgain()!);
        await advance(5000);
        expect(pc.client.sent).toHaveLength(1);
        pc.up = true;
        await fireEvent.press(sendAgain()!);
        await advance(5000);
        expect(replaced(pc)).toEqual([1, 1]);
    });

    it.each(ways)('%s that fails twice and then works leaves one exchange, and says each time the earlier answer is still there', async (way) => {
        const pc = fakePc();
        await open(pc.client);
        pc.fails = true;
        for (let failed = 0; failed < 2; failed++) {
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
