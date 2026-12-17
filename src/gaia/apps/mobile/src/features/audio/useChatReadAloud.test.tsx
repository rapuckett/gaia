// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { ReactNode } from 'react';

import type { Message } from '@/api/client.types';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { useVoicePrefs } from '@/features/voice/voicePrefs';

import { useReadAloudStore } from './readAloudStore';
import { markTurn, useTalkBack } from './talkBack';
import { useChatReadAloud } from './useChatReadAloud';

jest.mock('@/data', () => ({ useSpeechSettings: () => ({ data: { auto: false, speed: 100 } }) }));
jest.mock('./ReadAloud', () => ({ useReadAloudVoice: () => ({ language: 'en-US', voiceId: null, appLocale: 'en', rate: 1 }) }));

const reply = { id: 7, session_id: 's', role: 'assistant', content: 'It is Thursday.' } as unknown as Message;
const question = { id: 6, session_id: 's', role: 'user', content: 'When?' } as unknown as Message;
const idle = { status: 'idle', error: null, stopState: undefined, failed: false, failure: undefined } as never;
const running = { ...(idle as object), status: 'streaming' } as never;

let speech: FakeSpeech;
const wrapper = ({ children }: { children: ReactNode }) => <SpeechOverride.Provider value={{ speech, os: 'ios' }}>{children}</SpeechOverride.Provider>;

/** A turn that runs and ends, with the reply saved. */
async function runTurn() {
    const hook = await renderHook((p: { stream: never; saved: Message[] }) => useChatReadAloud('s', p.stream, p.saved), { wrapper, initialProps: { stream: running, saved: [question] } });
    await act(async () => hook.rerender({ stream: idle, saved: [question, reply] }));
    return hook;
}

beforeEach(() => {
    speech = new FakeSpeech();
    speech.holdSpeech = true;
    speech.languageList = [{ tag: 'en-US', name: 'English', recognition: { ok: true }, speech: { ok: true } }];
    useVoicePrefs.setState({ talkBack: true });
});
afterEach(() => {
    useReadAloudStore.getState().stop();
    useTalkBack.setState({ dictated: {}, readingId: null });
});

describe('talk back on a finished reply', () => {
    it('reads the reply of a dictated message', async () => {
        markTurn('s', true);
        await runTurn();
        expect(useReadAloudStore.getState().messageId).toBe('s:7');
        expect(useTalkBack.getState().readingId).toBe('s:7');
    });

    it('stays silent for a typed message', async () => {
        markTurn('s', false);
        await runTurn();
        expect(useReadAloudStore.getState().messageId).toBeNull();
    });

    it('stays silent with the setting off', async () => {
        useVoicePrefs.setState({ talkBack: false });
        markTurn('s', true);
        await runTurn();
        expect(useReadAloudStore.getState().messageId).toBeNull();
    });

    it('stops when the app goes to the background', async () => {
        let onChange: (state: string) => void = () => undefined;
        jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, fn: (state: string) => void) => {
            onChange = fn;
            return { remove: () => undefined };
        }) as never);
        markTurn('s', true);
        await runTurn();
        expect(useReadAloudStore.getState().messageId).toBe('s:7');
        act(() => onChange('background'));
        expect(useReadAloudStore.getState().messageId).toBeNull();
    });

    it('stops when the chat is left', async () => {
        markTurn('s', true);
        const hook = await runTurn();
        await hook.unmount();
        expect(useReadAloudStore.getState().messageId).toBeNull();
    });
});
