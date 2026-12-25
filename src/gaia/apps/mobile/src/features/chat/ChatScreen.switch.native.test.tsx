// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Component, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { advance, ANSWER, CHAT, fakePc, mountChat, quit } from '@/test-support/unsentChat';

import { ChatScreen } from './ChatScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const skipped: boolean[] = [];
/** Notes, as the page goes, whether its fades out were skipped; the shared mock only shows what is inside. */
class NotesExits extends Component<{ skipExiting?: boolean; children: ReactNode }> {
    componentWillUnmount() {
        skipped.push(!!this.props.skipExiting);
    }
    render() {
        return this.props.children;
    }
}
beforeAll(() => {
    jest.requireMock('react-native-reanimated').LayoutAnimationConfig = NotesExits;
});

const t = translator('en');
const useShown = create(() => ({ id: CHAT }));
function Page() {
    return <ChatScreen sessionId={useShown((s) => s.id)} />;
}

(Platform.OS === 'web' ? describe.skip : describe)('going from one chat to another', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-a.local:4243', pcId: 'pc-a' });
    });
    afterEach(async () => {
        await quit();
        jest.useRealTimers();
    });

    it('takes the old chat down whole, so none of its text fades over the new one', async () => {
        const pc = fakePc();
        await mountChat(pc.client, <Page />);
        expect(screen.getByText(ANSWER)).toBeTruthy();
        const box = screen.getByTestId('composer-input');
        await fireEvent(screen.getByTestId('chat-transcript-area'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 400 } } });
        pc.client.getMessages = () => new Promise(() => undefined);
        pc.client.getSession = () => new Promise(() => undefined);
        skipped.length = 0;
        await act(async () => useShown.setState({ id: 'chat-2' }));
        await advance(0);
        expect(screen.queryByText(ANSWER)).toBeNull();
        expect(screen.getByLabelText(t('chat.loadingMessages'))).toBeTruthy();
        expect(screen.getByTestId('composer-input')).not.toBe(box);
        expect(skipped).toEqual([true]);
    });
});
