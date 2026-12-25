// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform } from 'react-native';
import { create } from 'zustand';

import type { Session } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { ChatScreen } from '@/features/chat/ChatScreen';
import { NewChatScreen } from '@/features/new-chat';
import { GateReachProvider } from '@/features/setup/gateReach';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { usePcReachStore } from '@/state/pcReach';
import { advance, CHAT, fakePc, mountChat, quit, STARTING, READY, type, type FakePc } from '@/test-support/unsentChat';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/features/chat/header', () => ({ ChatHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const POLLED_MS = 31_000;
/** The cards that wait, under the one line that says so. */
const waits = () => (screen.queryByText(t('queue.starting')) ? screen.getAllByTestId(/^queued-remove-/) : []);
const notSent = () => screen.queryAllByText(t('queue.notSentBare'));
const box = () => screen.getByTestId('composer-input').props.value;
const sent = (pc: FakePc) => pc.client.sent.map((s) => s.message);
const reach = () => usePcReachStore.getState().reach;
const connect = (id: string) => act(async () => useConnectionStore.getState().setConnection({ baseUrl: `https://${id}.local:4243`, pcId: id }));

const useGate = create(() => ({ looking: false }));
const looking = (on: boolean) => useGate.setState({ looking: on });

/** The gate says `unknown` until its check ends, as at launch. */
function App({ chat: opened }: { chat: string | null }) {
    const [chat, setChat] = useState(opened);
    const unknown = useGate((s) => s.looking);
    return (
        <GateReachProvider value={unknown ? 'unknown' : null}>
            <PcReachHost />
            {chat ? <ChatScreen sessionId={chat} /> : <NewChatScreen onOpen={setChat} onChooseDocuments={jest.fn()} />}
        </GateReachProvider>
    );
}

async function start(chat: string | null, { up = false, stillLooking = false } = {}) {
    const pc = Object.assign(fakePc(), { made: 0, up });
    pc.client.createSession = async () => {
        pc.made += 1;
        return { id: CHAT, title: 'A chat', document_ids: [] } as unknown as Session;
    };
    looking(stillLooking);
    const show = () => mountChat(pc.client, <App chat={chat} />);
    await show();
    await advance(5_000);
    return { pc, show };
}

describeNative.each([['an open chat', CHAT], ['a new chat', null]])('a message sent in %s while the PC cannot be reached', (_name, chat) => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        await connect('pc-a');
    });
    afterEach(async () => {
        await quit();
        jest.useRealTimers();
    });

    it('waits, and goes out by itself, once and in order, when the PC is back', async () => {
        const { pc } = await start(chat);
        expect(reach()).toBe('unreachable');
        await type('First');
        await type('Second');
        expect(box()).toBe('');
        expect(waits()).toHaveLength(2);
        await advance(POLLED_MS);
        expect(sent(pc)).toEqual([]);
        pc.up = true;
        await advance(POLLED_MS);
        expect(sent(pc)).toEqual(['First', 'Second']);
        expect(pc.made).toBe(chat ? 0 : 1);
        expect(waits()).toHaveLength(0);
        await advance(POLLED_MS);
        expect(sent(pc)).toHaveLength(2);
    });

    it('waits while the app is still looking for the PC, which then turns out to be away', async () => {
        const { pc } = await start(chat, { stillLooking: true });
        expect(reach()).toBe('unknown');
        await type('First');
        expect(waits()).toHaveLength(1);
        await act(async () => looking(false));
        await advance(5_000);
        expect(reach()).toBe('unreachable');
        expect(sent(pc)).toEqual([]);
        expect(waits()).toHaveLength(1);
        pc.up = true;
        await advance(POLLED_MS);
        expect(sent(pc)).toEqual(['First']);
    });

    it('keeps waiting for a PC that is back but whose GAIA is still starting', async () => {
        const { pc } = await start(chat);
        await type('First');
        pc.status = STARTING;
        pc.up = true;
        await advance(POLLED_MS);
        expect(reach()).toBe('answered');
        expect(sent(pc)).toEqual([]);
        pc.status = READY;
        await advance(POLLED_MS);
        expect(sent(pc)).toEqual(['First']);
    });

    it('goes out once to a PC that comes back slow', async () => {
        const { pc } = await start(chat);
        await type('First');
        const status = pc.client.getSystemStatus;
        pc.client.getSystemStatus = async (options) => {
            await new Promise((done) => setTimeout(done, 4_000));
            return status(options);
        };
        pc.up = true;
        await advance(POLLED_MS);
        await advance(POLLED_MS);
        expect(sent(pc)).toEqual(['First']);
        expect(notSent()).toHaveLength(0);
    });

    it('waits again when the PC goes away once more', async () => {
        const { pc } = await start(chat, { up: true });
        expect(reach()).toBe('answered');
        pc.up = false;
        await advance(POLLED_MS);
        await advance(POLLED_MS);
        expect(reach()).toBe('unreachable');
        await type('First');
        expect(waits()).toHaveLength(1);
        pc.up = true;
        await advance(POLLED_MS);
        expect(sent(pc)).toEqual(['First']);
    });

    it('comes back as Not sent after the app was closed, and goes out only when asked', async () => {
        const { pc, show } = await start(chat);
        await type('First');
        await quit();
        pc.up = true;
        await show();
        await advance(POLLED_MS);
        expect(notSent()).toHaveLength(1);
        expect(sent(pc)).toEqual([]);
        await fireEvent.press(screen.getByLabelText(t('queue.sendAgainAria', { text: 'First' })));
        await advance(5_000);
        expect(sent(pc)).toEqual(['First']);
    });

    it('never goes to another PC, and is there again, unsent, with the first', async () => {
        const { pc } = await start(chat);
        await type('First');
        await connect('pc-b');
        pc.up = true;
        await advance(POLLED_MS);
        expect(sent(pc)).toEqual([]);
        expect(screen.queryByText('First')).toBeNull();
        await connect('pc-a');
        await advance(POLLED_MS);
        expect(notSent()).toHaveLength(1);
        expect(screen.getByText('First')).toBeTruthy();
        expect(sent(pc)).toEqual([]);
    });

    it('is tried once when the PC refuses it, and the text can be taken back', async () => {
        const { pc } = await start(chat);
        await type('First');
        const refusal = new GaiaApiError(422, 'Too long for this model.');
        if (chat) pc.refuseWith = refusal;
        else pc.client.createSession = async () => {
            pc.made += 1;
            throw refusal;
        };
        pc.up = true;
        await advance(POLLED_MS);
        await advance(POLLED_MS);
        expect(chat ? sent(pc) : pc.made).toEqual(chat ? ['First'] : 1);
        expect(screen.getByText('Too long for this model.')).toBeTruthy();
        await fireEvent.press(screen.getByLabelText(t('queue.editAria', { text: 'First' })));
        expect(box()).toBe('First');
    });
});

describeNative('another PC picked while a new chat is being made', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        await connect('pc-a');
    });
    afterEach(async () => {
        await quit();
        jest.useRealTimers();
    });

    it.each([true, false])('sends nothing there (it had waited: %s)', async (waited) => {
        const { pc } = await start(null, { up: !waited });
        let made = () => {};
        pc.client.createSession = async () => {
            await new Promise<void>((done) => (made = done));
            return { id: CHAT, title: 'A chat', document_ids: [] } as unknown as Session;
        };
        await type('First');
        pc.up = true;
        await advance(POLLED_MS);
        await connect('pc-b');
        await act(async () => made());
        await advance(POLLED_MS);
        expect(sent(pc)).toEqual([]);
        expect(box()).toBe(waited ? '' : 'First');
    });
});
