// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform } from 'react-native';

import { sendTurn } from '@/data';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { useChatStreamStore } from '@/state/chatStreams';
import { useConnectionStore } from '@/state/connection';
import { advance, CHAT, fakePc, message, mountChat, quit, type } from '@/test-support/unsentChat';

import { ChatScreen } from './ChatScreen';

const mockRunning: boolean[] = [];
jest.mock('@/features/composer', () => {
    const actual = jest.requireActual('@/features/composer');
    return {
        ...actual,
        Composer: (props: { running?: boolean }) => {
            mockRunning.push(!!props.running);
            return <actual.Composer {...props} />;
        },
    };
});
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const REPLY = 'The hours.';

function gate() {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    return { open, opened };
}

function onThePhone() {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-a.local:4243', pcId: 'pc-a' });
        mockRunning.length = 0;
    });
    afterEach(async () => {
        await quit();
        useChatStreamStore.setState({ turns: {}, resolved: {} });
        jest.useRealTimers();
    });
}

describeNative('messages queued behind a reply', () => {
    onThePhone();

    async function open() {
        const pc = fakePc();
        const first = gate();
        const answer = pc.client.sendMessage.bind(pc.client);
        pc.client.sendMessage = async function* (chat, text, options) {
            if (text === 'First') await first.opened;
            yield* answer(chat, text, options);
        };
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        await advance(1_000);
        return { pc, first };
    }

    it('keep Stop in place until the last one is answered', async () => {
        const { pc, first } = await open();
        await type('First');
        await type('Second');
        await type('Third');
        mockRunning.length = 0;
        await act(async () => first.open());
        await advance(3_000);
        expect(pc.client.sent.map((s) => s.message)).toEqual(['First', 'Second', 'Third']);
        // One change, from running to done: no idle box between two of them.
        expect(mockRunning.filter((on, i) => on !== mockRunning[i - 1])).toEqual([true, false]);
    });

    it('stay ahead of what is sent while the next one is on its way, and Stop returns them to the box', async () => {
        const { pc, first } = await open();
        const outcome = gate();
        pc.client.getFollowUpOutcome = async () => {
            await outcome.opened;
            return { returned: ['Second'], taken: [] };
        };
        await type('First');
        await act(async () => useComposerQueueStore.setState({ byChat: { [CHAT]: [{ id: 1, text: 'Second', state: 'delivered' }] } }));
        await act(async () => first.open());
        await advance(1_000);
        expect(screen.getByTestId('composer-stop')).toBeTruthy();
        await type('Third');
        expect(pc.client.sent.map((s) => s.message)).toEqual(['First']);
        await fireEvent.press(screen.getByTestId('composer-stop'));
        await act(async () => outcome.open());
        await advance(6_000);
        expect(pc.client.sent.map((s) => s.message)).toEqual(['First']);
        expect(screen.getByTestId('composer-input').props.value).toBe('Second\n\nThird');
    });
});

describeNative('the reply of a new chat', () => {
    onThePhone();

    it('shows once when the first read of the chat already has it before the turn ends', async () => {
        const pc = fakePc();
        pc.saved.length = 0;
        const read = gate();
        const end = gate();
        const list = pc.client.getMessages.bind(pc.client);
        pc.client.getMessages = async (...args) => {
            await read.opened;
            return list(...args);
        };
        pc.client.sendMessage = async function* () {
            yield { type: 'chunk', content: REPLY };
            pc.saved.push(message(1, 'user', 'Hi'), message(2, 'assistant', REPLY));
            await end.opened;
            yield { type: 'done', message_id: 2, content: REPLY };
        };
        let show = (_on: boolean) => {};
        function App() {
            const [on, setOn] = useState(false);
            show = setOn;
            return on ? <ChatScreen sessionId={CHAT} /> : null;
        }
        const { queryClient } = await mountChat(pc.client, <App />);
        await act(async () => void sendTurn({ client: pc.client, queryClient }, CHAT, 'Hi', { newChat: true }));
        await act(async () => show(true));
        await advance(300);
        await act(async () => read.open());
        await advance(300);
        expect(screen.getAllByText(new RegExp(REPLY))).toHaveLength(1);
        await act(async () => end.open());
        await advance(300);
        expect(screen.getAllByText(new RegExp(REPLY))).toHaveLength(1);
        expect(screen.getByTestId('regenerate')).toBeTruthy();
    });
});
