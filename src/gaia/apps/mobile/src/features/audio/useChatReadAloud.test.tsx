// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { ReactNode } from 'react';

import type { Message } from '@/api/client.types';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { useVoicePrefs } from '@/features/voice/voicePrefs';
import { setAppActivity } from '@/state/appActivity';

import { useReadAloudStore } from './readAloudStore';
import { markTurn, markVoiced, stopTalkBack, useTalkBack } from './talkBack';
import { useChatReadAloud } from './useChatReadAloud';

let mockAuto = false;
jest.mock('@/data', () => ({ useSpeechSettings: () => ({ data: { auto: mockAuto, speed: 100 } }) }));
jest.mock('./ReadAloud', () => ({ useReadAloudVoice: () => ({ language: 'en-US', voiceId: null, appLocale: 'en', rate: 1 }) }));

const reply = { id: 7, session_id: 's', role: 'assistant', content: 'It is Thursday.' } as unknown as Message;
const question = { id: 6, session_id: 's', role: 'user', content: 'When?' } as unknown as Message;
const idle = { status: 'idle', error: null, stopState: undefined, failed: false, failure: undefined } as never;
const running = { ...(idle as object), status: 'streaming' } as never;

let speech: FakeSpeech;
let os: 'ios' | 'android' = 'ios';
const wrapper = ({ children }: { children: ReactNode }) => <SpeechOverride.Provider value={{ speech, os }}>{children}</SpeechOverride.Provider>;

/** A turn that runs and ends, with the reply saved. */
async function runTurn() {
    const hook = await renderHook((p: { stream: never; saved: Message[] }) => useChatReadAloud('s', p.stream, p.saved), { wrapper, initialProps: { stream: running, saved: [question] } });
    await act(async () => hook.rerender({ stream: idle, saved: [question, reply] }));
    return hook;
}

beforeEach(() => {
    mockAuto = false;
    os = 'ios';
    speech = new FakeSpeech();
    speech.holdSpeech = true;
    speech.languageList = [{ tag: 'en-US', name: 'English', recognition: { ok: true }, speech: { ok: true } }];
    useVoicePrefs.setState({ talkBack: true });
});
afterEach(() => {
    jest.restoreAllMocks();
    useReadAloudStore.getState().stop();
    useTalkBack.setState({ dictated: {}, readingId: null, voiced: {} });
    setAppActivity({ voiceOpen: false });
});

describe('a reply that finishes behind voice mode', () => {
    const close = () => act(async () => setAppActivity({ voiceOpen: false }));

    beforeEach(() => {
        mockAuto = true;
        setAppActivity({ voiceOpen: true });
    });

    it('is read once voice mode closes, not over it', async () => {
        await runTurn();
        expect(speech.spoken).toEqual([]);
        await close();
        expect(useReadAloudStore.getState().messageId).toBe('s:7');
        expect(speech.spoken.map((s) => s.text)).toEqual(['It is Thursday.']);
    });

    it('is not read again when voice mode sent the message and spoke the reply', async () => {
        markVoiced('s');
        await runTurn();
        await close();
        expect(speech.spoken).toEqual([]);
    });

    it('is read when voice mode was closed before it finished', async () => {
        markVoiced('s');
        const hook = await renderHook((p: { stream: never; saved: Message[] }) => useChatReadAloud('s', p.stream, p.saved), { wrapper, initialProps: { stream: running, saved: [question] } });
        await close();
        await act(async () => hook.rerender({ stream: idle, saved: [question, reply] }));
        expect(speech.spoken.map((s) => s.text)).toEqual(['It is Thursday.']);
    });
});

describe('talk back on a finished reply', () => {
    it('reads the reply of a dictated message', async () => {
        markTurn('s', true);
        await runTurn();
        expect(useReadAloudStore.getState().messageId).toBe('s:7');
        expect(useTalkBack.getState().readingId).toBe('s:7');
    });

    it.each(['call', 'silent', 'otherAudio'] as const)('stays silent when the phone reports %s, and leaves the button', async (blocker) => {
        speech.blocker = blocker;
        markTurn('s', true);
        await runTurn();
        expect(speech.calls).toContain('talkBackBlocker');
        expect(speech.spoken).toEqual([]);
        expect(useReadAloudStore.getState()).toMatchObject({ messageId: null, error: null });
        expect(useTalkBack.getState().readingId).toBeNull();
    });

    it('stays silent when the phone state can\'t be read', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        speech.talkBackBlocker = async () => {
            throw new Error('gone');
        };
        markTurn('s', true);
        await runTurn();
        expect(speech.spoken).toEqual([]);
        expect(useTalkBack.getState().readingId).toBeNull();
    });

    it('reads ambient on iOS, so the ring switch silences it', async () => {
        markTurn('s', true);
        await runTurn();
        expect(speech.spoken.length).toBeGreaterThan(0);
        for (const piece of speech.spoken) expect(piece.ambient).toBe(true);
    });

    it('reads on Android without ambient', async () => {
        os = 'android';
        markTurn('s', true);
        await runTurn();
        expect(speech.spoken.length).toBeGreaterThan(0);
        for (const piece of speech.spoken) expect(piece.ambient).toBe(false);
    });

    it('"Read each reply aloud" plays on silent, unchecked', async () => {
        mockAuto = true;
        speech.blocker = 'otherAudio';
        markTurn('s', false);
        await runTurn();
        expect(speech.calls).not.toContain('talkBackBlocker');
        expect(speech.spoken.length).toBeGreaterThan(0);
        for (const piece of speech.spoken) expect(piece.ambient).toBe(false);
    });

    it('typing while the phone is checked cancels it', async () => {
        let answer: (b: null) => void = () => undefined;
        speech.talkBackBlocker = () => new Promise((resolve) => (answer = resolve));
        markTurn('s', true);
        await runTurn();
        stopTalkBack();
        await act(async () => answer(null));
        expect(speech.spoken).toEqual([]);
        expect(useReadAloudStore.getState().messageId).toBeNull();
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
