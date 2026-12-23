// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'test-renderer';

import type { GaiaClient } from '@/api/client.types';
import { GaiaClientProvider } from '@/data/GaiaClientProvider';
import { ConnectionOverride } from '@/features/pairing/routes';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { hydrateVoicePrefs, useVoicePrefs } from '@/features/voice/voicePrefs';
import { AUTO_SEND_MS } from '@/features/voice/dictation';
import { ENDPOINT_FLOOR_MS } from '@/features/voice/voiceLoop';
import { recentVoiceSteps, STEP_TIMEOUT_MS, VoiceStepTimeout } from '@/features/voice/voiceSteps';

import { useReadAloudStore } from '@/features/audio/readAloudStore';
import { startedTalkBack } from '@/features/audio/talkBack';

import { Composer } from './Composer';

const mockAsk = jest.fn();
jest.mock('@/features/voice/useMicAccess', () => ({ useMicAccess: () => ({ ask: mockAsk, element: null }) }));
jest.mock('@/features/voice/pairRoute', () => ({ openPairing: jest.fn() }));
jest.mock('@/features/audio/TalkBackChip', () => ({ TalkBackChip: 'TalkBackChip' }));
jest.mock('./AttachButton', () => ({ AttachButton: 'AttachButton' }));
jest.mock('./AttachmentChips', () => ({ AttachmentChips: 'AttachmentChips' }));
jest.mock('@/i18n/useT', () => ({
    deviceLanguageCode: () => 'en',
    deviceLanguageTag: () => 'en-US',
    useLocaleCode: () => 'en',
    useT: () => Object.assign((key: string) => key, { bare: (key: string) => key, plural: (key: string) => key }),
}));
jest.mock('@/ui/icons', () => ({ ArrowUp: 'ArrowUp', Square: 'Square' }));
jest.mock('@/features/voice/DictationUi', () => {
    const { createElement: el } = jest.requireActual('react');
    const host = (type: string) => (props: Record<string, unknown>) => el(type, props, props.children as ReactNode);
    return {
        DictateButton: host('DictateButton'),
        DictationNotice: host('DictationNotice'),
        DictationSurface: host('DictationSurface'),
        DictationTimer: host('DictationTimer'),
        LevelMeter: host('LevelMeter'),
        LiveText: host('LiveText'),
        SendCountdown: host('SendCountdown'),
        SendingSoonLine: host('SendingSoonLine'),
        useDictationAnnouncements: () => undefined,
    };
});
jest.mock('@/features/voice/SpeechUnavailable', () => {
    const { createElement: el } = jest.requireActual('react');
    return { SpeechUnavailableNotice: (props: Record<string, unknown>) => el('SpeechUnavailableNotice', props) };
});
jest.mock('@/ui', () => {
    const { createElement: el } = jest.requireActual('react');
    const host = (type: string) => (props: Record<string, unknown>) => el(type, props, props.children as ReactNode);
    return { Pressable: host('Pressable'), Button: host('Button'), IconButton: host('IconButton'), ActionButton: host('ActionButton'), Notice: host('Notice'), TextField: host('TextField'), Row: host('Row'), Stack: host('Stack'), ScrollFade: host('ScrollFade'), useTheme: () => ({ colors: {}, radius: {} }) };
});

type Root = ReturnType<typeof createRoot>;
const find = (r: Root, name: string) => r.container.queryAll((i) => i.type === name)[0];
const input = (r: Root) => r.container.queryAll((i) => i.props.testID === 'composer-input')[0]!;

/** A paired PC whose every call is recorded: dictation must never make one. */
function recordingPc() {
    const calls: string[] = [];
    const client = new Proxy({} as GaiaClient, {
        get: (_target, name) => (...args: unknown[]) => {
            calls.push(String(name));
            return Promise.reject(new Error(`dictation called the PC: ${String(name)}(${JSON.stringify(args).slice(0, 80)})`));
        },
    });
    return { client, calls };
}

const PAIRED = { baseUrl: 'https://192.168.1.20:4443', pcId: 'pc-1', pinned: true as const };

const roots: Root[] = [];

async function mount(speech: FakeSpeech, connection: typeof PAIRED | null, client: GaiaClient | null = null, onSend: () => void = jest.fn()) {
    const r = createRoot();
    roots.push(r);
    const composer = createElement(SpeechOverride.Provider, { value: { speech, os: 'ios' } }, createElement(Composer, { onSend }));
    const props = { client } as { client: GaiaClient | null; children: ReactNode };
    const tree = createElement(GaiaClientProvider, props, createElement(ConnectionOverride.Provider, { value: connection }, composer));
    await act(async () => r.render(tree));
    return r;
}

const tapMic = async (r: Root) => {
    await act(async () => find(r, 'DictateButton')!.props.onPress());
};

describe('Composer dictation', () => {
    beforeEach(() => mockAsk.mockReset());
    // A run still listening keeps its five-minute cap until the box goes away.
    afterEach(async () => {
        for (const r of roots.splice(0)) await act(async () => r.unmount());
    });

    it("fills the box from the phone's own recognizer with no PC paired, and leaves the words unsent", async () => {
        mockAsk.mockResolvedValue('granted');
        const speech = new FakeSpeech();
        const r = await mount(speech, null);
        await act(async () => input(r).props.onChangeText('Note:'));
        await tapMic(r);
        expect(speech.listens).toEqual([{ tag: 'en-US', partials: true }]);
        await act(async () => speech.emitPartial('buy milk'));
        expect(find(r, 'LiveText')!.props).toMatchObject({ text: 'Note:', partial: 'buy milk' });
        await tapMic(r);
        expect(speech.stops).toBe(1);
        expect(input(r).props.value).toBe('Note: buy milk');
    });

    describe('sends when you stop talking', () => {
        const press = (r: Root, id: string) => act(async () => r.container.queryAll((i) => i.props.testID === id)[0]!.props.onPress());
        const run = async (onSend: jest.Mock, speak = 'buy milk now') => {
            mockAsk.mockResolvedValue('granted');
            const speech = new FakeSpeech();
            const r = await mount(speech, PAIRED, null, onSend);
            await act(async () => input(r).props.onChangeText('Note:'));
            await tapMic(r);
            await act(async () => speech.emitPartial(speak));
            return { speech, r };
        };
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => {
            jest.useRealTimers();
            useVoicePrefs.setState({ autoSend: true });
        });

        it('counts down on a pause, labels Send "Sending…", then sends the whole message', async () => {
            const onSend = jest.fn();
            const { r } = await run(onSend);
            await act(async () => jest.advanceTimersByTime(ENDPOINT_FLOOR_MS));
            expect(find(r, 'SendCountdown')!.props.active).toBe(true);
            expect(r.container.queryAll((i) => i.props.testID === 'composer-send')[0]!.props.accessibilityLabel).toBe('mobileApp.dictation.sending');
            expect(r.container.queryAll((i) => i.props.testID === 'composer-send')[0]!.props.label).toBe('composer.send');
            expect(onSend).not.toHaveBeenCalled();
            await act(async () => jest.advanceTimersByTime(AUTO_SEND_MS));
            expect(onSend).toHaveBeenCalledWith('Note: buy milk now', { dictated: true });
            expect(input(r).props.value).toBe('');
        });

        it('tapping the field stops dictation and keeps the words, with no send', async () => {
            const onSend = jest.fn();
            const { r, speech } = await run(onSend);
            await act(async () => jest.advanceTimersByTime(ENDPOINT_FLOOR_MS));
            await press(r, 'dictation-field');
            expect(speech.stops).toBe(1);
            await act(async () => speech.emitFinal('buy milk now'));
            await act(async () => jest.advanceTimersByTime(AUTO_SEND_MS * 2));
            expect(onSend).not.toHaveBeenCalled();
            expect(input(r).props.value).toBe('Note: buy milk now');
        });

        it('tapping the field opens the keyboard once dictation has ended', async () => {
            const onSend = jest.fn();
            const { r, speech } = await run(onSend);
            await press(r, 'dictation-field');
            await act(async () => speech.emitFinal('buy milk now'));
            const focus = jest.fn();
            await act(async () => input(r).props.inputRef({ focus }));
            expect(focus).toHaveBeenCalledTimes(1);
        });

        it('tapping Send during the countdown sends at once', async () => {
            const onSend = jest.fn();
            const { r } = await run(onSend);
            await act(async () => jest.advanceTimersByTime(ENDPOINT_FLOOR_MS));
            await press(r, 'composer-send');
            expect(onSend).toHaveBeenCalledWith('Note: buy milk now', { dictated: true });
        });

        it('with the setting off, or a single word, nothing sends', async () => {
            useVoicePrefs.setState({ autoSend: false });
            const off = jest.fn();
            await run(off);
            await act(async () => jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS));
            expect(off).not.toHaveBeenCalled();
            useVoicePrefs.setState({ autoSend: true });
            const one = jest.fn();
            mockAsk.mockResolvedValue('granted');
            const speech = new FakeSpeech();
            const r = await mount(speech, PAIRED, null, one);
            await tapMic(r);
            await act(async () => speech.emitPartial('um'));
            await act(async () => jest.advanceTimersByTime(ENDPOINT_FLOOR_MS + AUTO_SEND_MS));
            expect(one).not.toHaveBeenCalled();
            expect(find(r, 'SendCountdown')!.props.active).toBe(false);
        });
    });

    it('joins with one space only when the box does not already end in whitespace', async () => {
        useVoicePrefs.setState({ autoSend: false });
        mockAsk.mockResolvedValue('granted');
        const speech = new FakeSpeech();
        const r = await mount(speech, PAIRED);
        await act(async () => input(r).props.onChangeText('Note: '));
        await tapMic(r);
        await act(async () => speech.emitFinal('buy milk'));
        expect(input(r).props.value).toBe('Note: buy milk');
        useVoicePrefs.setState({ autoSend: true });
    });

    it('listens in the language chosen in Settings › Voice', async () => {
        mockAsk.mockResolvedValue('granted');
        await hydrateVoicePrefs();
        useVoicePrefs.setState({ language: 'ar-SA' });
        const speech = new FakeSpeech();
        speech.recognition['ar-SA'] = { ok: true };
        try {
            const r = await mount(speech, PAIRED);
            await tapMic(r);
            expect(speech.listens).toEqual([{ tag: 'ar-SA', partials: true }]);
        } finally {
            await act(async () => useVoicePrefs.setState({ language: null }));
        }
    });

    it('a refused microphone never listens, and says so with the way to Settings', async () => {
        mockAsk.mockResolvedValue('denied');
        const speech = new FakeSpeech();
        const r = await mount(speech, PAIRED);
        await tapMic(r);
        expect(speech.listens).toEqual([]);
        expect(find(r, 'SpeechUnavailableNotice')!.props.message).toMatchObject({ title: 'mobileApp.voice.noPermission.title', actions: ['openSettings', 'dismiss'] });
    });

    it("asks only about the phone's own language: no slow read of every language before listening", async () => {
        mockAsk.mockResolvedValue('granted');
        const speech = new FakeSpeech();
        const r = await mount(speech, null);
        await tapMic(r);
        expect(speech.calls).toEqual(['recognitionAvailability', 'requestPermissions', 'listen']);
        expect(find(r, 'DictateButton')!.props.phase).toBe('listening');
        expect(recentVoiceSteps().slice(-3)).toEqual([
            'listen start {"tag":"en-US"}',
            expect.stringMatching(/^listen done \{"tag":"en-US","ms":\d+\}$/),
            'dictation listening {"tag":"en-US"}',
        ]);
    });

    it('shows the mic busy while the phone checks, and names the call that hung once it times out', async () => {
        jest.useFakeTimers();
        try {
            mockAsk.mockResolvedValue('granted');
            const speech = new FakeSpeech();
            speech.hang.add('recognitionAvailability');
            const r = await mount(speech, PAIRED);
            await tapMic(r);
            expect(find(r, 'DictateButton')!.props.phase).toBe('opening');
            expect(find(r, 'DictationNotice')!.props.micFailure).toBeNull();
            await act(async () => jest.advanceTimersByTime(STEP_TIMEOUT_MS.recognitionAvailability));
            const failure = find(r, 'DictationNotice')!.props.micFailure;
            expect(failure).toBeInstanceOf(VoiceStepTimeout);
            expect((failure as VoiceStepTimeout).step).toBe('recognitionAvailability');
            expect(find(r, 'DictateButton')!.props.phase).toBe('idle');
            expect(speech.listens).toEqual([]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('a listen that never starts times out with its name and stops the recognizer', async () => {
        jest.useFakeTimers();
        try {
            mockAsk.mockResolvedValue('granted');
            const speech = new FakeSpeech();
            speech.hang.add('listen');
            const r = await mount(speech, PAIRED);
            await tapMic(r);
            expect(find(r, 'DictateButton')!.props.phase).toBe('opening');
            await act(async () => jest.advanceTimersByTime(STEP_TIMEOUT_MS.listen));
            expect(find(r, 'DictationNotice')!.props.control.state.error).toMatchObject({ hung: 'listen' });
            expect(find(r, 'DictateButton')!.props.phase).toBe('idle');
            expect(speech.cancels).toBe(1);
        } finally {
            jest.useRealTimers();
        }
    });

    it("a phone that can't recognize the language shows Design's warning, keeps the text and never touches the PC", async () => {
        const speech = new FakeSpeech();
        speech.recognition['en-US'] = { ok: false, reason: 'language_not_on_device', language: 'en-US' };
        const pc = recordingPc();
        const r = await mount(speech, PAIRED, pc.client);
        await act(async () => input(r).props.onChangeText('keep me'));
        await tapMic(r);
        expect(mockAsk).not.toHaveBeenCalled();
        expect(speech.listens).toEqual([]);
        expect(find(r, 'SpeechUnavailableNotice')!.props).toMatchObject({
            message: { title: 'mobileApp.voice.missing.title', body: 'mobileApp.voice.missing.ios' },
            language: 'English (United States)',
        });
        expect(input(r).props.value).toBe('keep me');
        expect(pc.calls).toEqual([]);
    });

    it('a permission refused by the recognizer itself shows the warning too, never the PC', async () => {
        mockAsk.mockResolvedValue('granted');
        const speech = new FakeSpeech();
        speech.listenRefusal = { reason: 'no_permission', which: 'speech' };
        const pc = recordingPc();
        const r = await mount(speech, PAIRED, pc.client);
        await tapMic(r);
        await act(async () => undefined);
        expect(find(r, 'SpeechUnavailableNotice')!.props.message).toMatchObject({ title: 'mobileApp.voice.noPermission.title', actions: ['openSettings', 'dismiss'] });
        expect(pc.calls).toEqual([]);
    });

    it('no mic button in a build without the phone speech module', async () => {
        const r = createRoot();
        roots.push(r);
        await act(async () => r.render(createElement(SpeechOverride.Provider, { value: { speech: null, os: 'ios' } }, createElement(Composer, { onSend: jest.fn() }))));
        expect(find(r, 'DictateButton')).toBeUndefined();
    });

    describe('talk back', () => {
        const press = async (r: Root, testID: string) => {
            await act(async () => r.container.queryAll((i) => i.props.testID === testID)[0]!.props.onPress());
        };
        const reading = () => {
            useReadAloudStore.setState({ messageId: 's:1', status: 'playing' });
            startedTalkBack('s:1');
        };
        afterEach(() => useReadAloudStore.setState({ messageId: null, status: null }));

        it('marks a message with dictated words, and a typed one not', async () => {
            mockAsk.mockResolvedValue('granted');
            const speech = new FakeSpeech();
            const onSend = jest.fn();
            const r = await mount(speech, null, null, onSend);
            await act(async () => input(r).props.onChangeText('Note:'));
            await tapMic(r);
            await act(async () => speech.emitPartial('buy milk'));
            await tapMic(r);
            await press(r, 'composer-send');
            expect(onSend).toHaveBeenLastCalledWith('Note: buy milk', { dictated: true });
            await act(async () => input(r).props.onChangeText('typed only'));
            await press(r, 'composer-send');
            expect(onSend).toHaveBeenLastCalledWith('typed only', { dictated: false });
        });

        it('typing in the field stops the reading', async () => {
            const r = await mount(new FakeSpeech(), null);
            reading();
            await act(async () => input(r).props.onChangeText('h'));
            expect(useReadAloudStore.getState().messageId).toBeNull();
        });

        it('starting dictation stops the reading', async () => {
            mockAsk.mockResolvedValue('granted');
            const r = await mount(new FakeSpeech(), null);
            reading();
            await tapMic(r);
            expect(useReadAloudStore.getState().messageId).toBeNull();
        });

        it('typing leaves a reading the person started with its own button alone', async () => {
            const r = await mount(new FakeSpeech(), null);
            useReadAloudStore.setState({ messageId: 's:2', status: 'playing' });
            await act(async () => input(r).props.onChangeText('h'));
            expect(useReadAloudStore.getState().messageId).toBe('s:2');
        });
    });
});
