// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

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

const open = (client: FakeGaiaClient) => mountChat(client, <ChatScreen sessionId={CHAT} />);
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
});
