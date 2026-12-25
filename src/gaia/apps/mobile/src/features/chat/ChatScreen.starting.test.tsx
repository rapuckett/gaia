// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';

import { GaiaApiError } from '@/api/errors';
import { queueNotSent, useComposerQueueStore } from '@/features/composer/composerQueue';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { advance, CHAT, fakePc, mountChat, quit, READY, STARTING, type, type FakePc } from '@/test-support/unsentChat';

import { ChatScreen } from './ChatScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const t = translator('en');
const NEXT_STATUS_MS = 31_000;
/** The cards that wait, under the one line that says so. */
const waits = () => (screen.queryByText(t('queue.starting')) ? screen.getAllByTestId(/^queued-remove-/) : []);
const sent = (pc: FakePc) => pc.client.sent.map((s) => s.message);
const rowAction = (key: 'queue.editAria' | 'queue.removeAria' | 'queue.sendAgainAria', text: string) => screen.getByLabelText(t(key, { text }));

describe('a message sent while GAIA is starting', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-a.local:4243', pcId: 'pc-a' });
    });
    afterEach(async () => {
        await quit();
        jest.useRealTimers();
    });

    async function open(status = STARTING) {
        const pc = fakePc();
        pc.status = status;
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        return pc;
    }

    it('leaves the box, waits, and goes out once in order when GAIA is ready', async () => {
        const pc = await open();
        await type('First');
        await type('Second');
        expect(screen.getByTestId('composer-input').props.value).toBe('');
        expect(waits()).toHaveLength(2);
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual([]);
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual(['First', 'Second']);
        expect(waits()).toHaveLength(0);
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toHaveLength(2);
    });

    it('can be edited and removed while it waits', async () => {
        const pc = await open();
        await type('First');
        await type('Second');
        await fireEvent.press(rowAction('queue.removeAria', 'First'));
        await fireEvent.press(rowAction('queue.editAria', 'Second'));
        await advance(10);
        expect(waits()).toHaveLength(0);
        expect(screen.getByTestId('composer-input').props.value).toBe('Second');
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual([]);
    });

    it('keeps waiting while the PC is away and GAIA starts again', async () => {
        const pc = await open();
        await type('First');
        pc.up = false;
        await advance(NEXT_STATUS_MS);
        pc.up = true;
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual([]);
        expect(waits()).toHaveLength(1);
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual(['First']);
    });

    it('keeps waiting when the chat opens again before the PC has said whether GAIA is ready', async () => {
        const pc = await open();
        await type('First');
        await screen.unmount();
        const { byChat } = useComposerQueueStore.getState();
        let answer = () => {};
        pc.client.getSystemStatus = async () => {
            await new Promise<void>((done) => (answer = done));
            return pc.status;
        };
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        await act(async () => useComposerQueueStore.setState({ byChat }));
        await advance(5000);
        expect(sent(pc)).toEqual([]);
        pc.status = READY;
        answer();
        await advance(5000);
        expect(sent(pc)).toEqual(['First']);
    });

    it('shows as Not sent, with its reason, when GAIA stops starting without working', async () => {
        const pc = await open();
        await type('First');
        pc.status = { ...READY, init_state: 'degraded' };
        pc.refuseWith = new GaiaApiError(503, 'The model server did not start.');
        await advance(NEXT_STATUS_MS);
        expect(waits()).toHaveLength(0);
        expect(screen.getByText(t('queue.notSentBare'))).toBeTruthy();
        expect(screen.getByText('The model server did not start.')).toBeTruthy();
        expect(sent(pc)).toEqual(['First']);
        expect(rowAction('queue.editAria', 'First')).toBeTruthy();
    });

    it('is not held back by an older message that shows as Not sent', async () => {
        const pc = await open();
        queueNotSent(CHAT, 'Older');
        await advance(10);
        await type('First');
        await type('Second');
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual(['First', 'Second']);
        expect(rowAction('queue.sendAgainAria', 'Older')).toBeTruthy();
    });

    it('comes back as Not sent after quitting, and goes out only when asked', async () => {
        const pc = await open();
        await type('First');
        await quit();
        pc.status = READY;
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual([]);
        await fireEvent.press(rowAction('queue.sendAgainAria', 'First'));
        await advance(5000);
        expect(sent(pc)).toEqual(['First']);
    });

    it('sends the one asked for after quitting, although an earlier one is still Not sent', async () => {
        const pc = await open();
        await type('First');
        await type('Second');
        await quit();
        pc.status = READY;
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        await fireEvent.press(rowAction('queue.sendAgainAria', 'Second'));
        await advance(5000);
        expect(sent(pc)).toEqual(['Second']);
        expect(rowAction('queue.sendAgainAria', 'First')).toBeTruthy();
    });
});
