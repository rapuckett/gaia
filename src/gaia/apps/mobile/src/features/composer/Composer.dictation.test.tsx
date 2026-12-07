// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'test-renderer';

import { FakeVoice } from '@/test-support/fakeVoice';
import { ConnectionOverride } from '@/features/pairing/routes';

import { Composer } from './Composer';

const mockAsk = jest.fn();
jest.mock('@/features/voice/useMicAccess', () => ({ useMicAccess: () => ({ ask: mockAsk, element: null }) }));
jest.mock('@/features/voice/pairRoute', () => ({ openPairing: jest.fn() }));
jest.mock('@/platform/pinnedFetch', () => ({ notifyNetworkFailure: jest.fn() }));
jest.mock('./AttachButton', () => ({ AttachButton: 'AttachButton' }));
jest.mock('./AttachmentChips', () => ({ AttachmentChips: 'AttachmentChips' }));
jest.mock('@/i18n/useT', () => ({ useLocaleCode: () => 'en', useT: () => Object.assign((key: string) => key, { bare: (key: string) => key, plural: (key: string) => key }) }));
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
        useDictationAnnouncements: () => undefined,
    };
});
jest.mock('@/ui', () => {
    const { createElement: el } = jest.requireActual('react');
    const host = (type: string) => (props: Record<string, unknown>) => el(type, props, props.children as ReactNode);
    return { Button: host('Button'), IconButton: host('IconButton'), Notice: host('Notice'), TextField: host('TextField'), Row: host('Row'), Stack: host('Stack'), ScrollFade: host('ScrollFade'), useTheme: () => ({ colors: {} }) };
});

type Root = ReturnType<typeof createRoot>;
const find = (r: Root, name: string) => r.container.queryAll((i) => i.type === name)[0];
const input = (r: Root) => r.container.queryAll((i) => i.props.testID === 'composer-input')[0]!;

const PAIRED = { baseUrl: 'https://192.168.1.20:4443', pcId: 'pc-1', pinned: true as const };

async function mount(voice: FakeVoice, connection: typeof PAIRED | null) {
    const r = createRoot();
    await act(async () => r.render(createElement(ConnectionOverride.Provider, { value: connection }, createElement(Composer, { onSend: jest.fn(), voice }))));
    return r;
}

const tapMic = async (r: Root) => {
    await act(async () => find(r, 'DictateButton')!.props.onPress());
};

describe('Composer dictation', () => {
    beforeEach(() => mockAsk.mockReset());

    it('speaks into the box through the paired PC and leaves the words unsent', async () => {
        mockAsk.mockResolvedValue('granted');
        const voice = new FakeVoice();
        const r = await mount(voice, PAIRED);
        await act(async () => input(r).props.onChangeText('Note:'));
        await tapMic(r);
        expect(voice.opened[0]).toMatchObject({ purpose: 'dictation', pcId: 'pc-1', url: 'wss://192.168.1.20:4443/api/voice/session' });
        await act(async () => voice.server(voice.opened[0]!.id, { type: 'final', text: 'buy milk' }));
        await tapMic(r);
        expect(input(r).props.value).toBe('Note: buy milk');
    });

    it('joins with one space only when the box does not already end in whitespace', async () => {
        mockAsk.mockResolvedValue('granted');
        const voice = new FakeVoice();
        const r = await mount(voice, PAIRED);
        await act(async () => input(r).props.onChangeText('Note: '));
        await tapMic(r);
        await act(async () => voice.server(voice.opened[0]!.id, { type: 'final', text: 'buy milk' }));
        await tapMic(r);
        expect(input(r).props.value).toBe('Note: buy milk');
    });

    it('while listening the box shows the typed text, the finals and the partial in one LiveText, and the input returns joined', async () => {
        mockAsk.mockResolvedValue('granted');
        const voice = new FakeVoice();
        const r = await mount(voice, PAIRED);
        await act(async () => input(r).props.onChangeText('Note:'));
        await tapMic(r);
        const id = voice.opened[0]!.id;
        await act(async () => voice.server(id, { type: 'final', text: 'The demo moved.' }));
        await act(async () => voice.server(id, { type: 'partial', text: 'who can' }));
        expect(find(r, 'LiveText')!.props).toMatchObject({ text: 'Note:', committed: 'The demo moved.', partial: 'who can' });
        expect(r.container.queryAll((i) => i.props.testID === 'composer-input')).toHaveLength(0);
        await tapMic(r);
        await act(async () => voice.server(id, { type: 'final', text: 'who can bring it' }));
        expect(find(r, 'LiveText')).toBeUndefined();
        expect(input(r).props.value).toBe('Note: The demo moved. who can bring it');
    });

    it('a refused microphone never opens a session', async () => {
        mockAsk.mockResolvedValue('denied');
        const voice = new FakeVoice();
        const r = await mount(voice, PAIRED);
        await tapMic(r);
        expect(voice.opened).toEqual([]);
    });

    it('an unpaired connection shows the pairing notice and keeps the text', async () => {
        const voice = new FakeVoice();
        const r = await mount(voice, null);
        await act(async () => input(r).props.onChangeText('keep me'));
        await tapMic(r);
        expect(mockAsk).not.toHaveBeenCalled();
        expect(find(r, 'DictationNotice')!.props.control.state.block).toBe('needs_paired_pc');
        expect(input(r).props.value).toBe('keep me');
    });

    it('a call during dictation puts the words in the box, unsent', async () => {
        mockAsk.mockResolvedValue('granted');
        const voice = new FakeVoice();
        const r = await mount(voice, PAIRED);
        await tapMic(r);
        const id = voice.opened[0]!.id;
        await act(async () => voice.server(id, { type: 'final', text: 'Hello' }));
        await act(async () => voice.server(id, { type: 'partial', text: 'there' }));
        await act(async () => voice.pause(id, 'interruption'));
        expect(input(r).props.value).toBe('Hello there');
    });
});
