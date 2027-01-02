// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { Dimensions, Platform } from 'react-native';
import { create } from 'zustand';

import type { ActiveModel, Session } from '@/api/client.types';
import type { FakeGaiaClient } from '@/api/fake';
import { createHttpClient } from '@/api/http';
import { ChatScreen } from '@/features/chat/ChatScreen';
import { CloudConsentHost, withCloudConsent } from '@/features/cloud-consent';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { setNewChatChoices } from '@/features/composer/newChatChoices';
import { NewChatScreen } from '@/features/new-chat';
import { GateReachProvider } from '@/features/setup/gateReach';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { translator } from '@/i18n/useT';
import { useChatAlertBannerStore } from '@/state/chatAlertBanner';
import { resetCloudConsentForTest } from '@/state/cloudConsent';
import { cancelConsentAsks, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { readNewChatDraft } from '@/state/newChatDraft';
import { useUndecidedStore } from '@/state/undecidedSends';
import { createRecordingFetch, jsonResponse, streamResponse } from '@/test-support/fakeFetch';
import { advance, fakePc, mountChat, quit, type } from '@/test-support/unsentChat';

import { WaitingMessagesHost } from './WaitingMessagesHost';

const mockPage = create<{ path: string }>(() => ({ path: '/' }));
const mockRouter = { replace: jest.fn(), push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => false };
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    usePathname: () => mockPage((s: { path: string }) => s.path),
    useRouter: () => mockRouter,
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/features/chat/header', () => ({ ChatHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));
const mockPans: { activeOffsetY?: number; onUpdate(e: { translationY: number }): void; onDeactivate(e: { velocityY: number }): void }[] = [];
jest.mock('react-native-gesture-handler', () => {
    const actual = jest.requireActual('react-native-gesture-handler');
    return {
        ...actual,
        GestureDetector: ({ children }: { children: unknown }) => children,
        usePanGesture: (config: (typeof mockPans)[number]) => (mockPans.push(config), {}),
    };
});

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const POLLED_MS = 31_000;
const HIDDEN = { includeHiddenElements: true };
const CLOUD = { inference_remote: true, inference_provider: 'fireworks', inference_provider_name: 'Fireworks AI', effective_model: 'glm' };
const UNKNOWN = { inference_remote: null, inference_provider: null };
const LOCAL = { inference_remote: false };

const go = async (path: string) => {
    await act(async () => mockPage.setState({ path }));
    await advance(1_000);
};
const connect = (id: string) => act(async () => useConnectionStore.getState().setConnection({ baseUrl: `https://${id}.local:4243`, pcId: id }));
const states = (chat: string) => (useComposerQueueStore.getState().byChat[chat] ?? []).map((m) => `${m.text}:${m.state}`);
const undecided = () => Object.values(useUndecidedStore.getState().byChat).flat();
const asks = () => useCloudConsentPrompt.getState().asks;
const banner = () => useChatAlertBannerStore.getState().alert;
const cancel = async () => {
    await fireEvent.press(screen.getByTestId('cloud-consent-cancel', HIDDEN));
    await advance(2_000);
};
const proceed = async () => {
    await advance(1_000);
    await fireEvent.press(screen.getByTestId('cloud-consent-continue', HIDDEN));
    await advance(2_000);
};

function App() {
    const { path } = mockPage();
    const chat = /^\/chat\/(.+)$/.exec(path)?.[1];
    return (
        <GateReachProvider value={null}>
            <PcReachHost />
            <WaitingMessagesHost />
            {chat ? <ChatScreen key={chat} sessionId={chat} /> : path === '/settings' ? null : <NewChatScreen key={path} onOpen={jest.fn()} onChooseDocuments={jest.fn()} />}
            <CloudConsentHost />
        </GateReachProvider>
    );
}

/** A PC whose chat turns go over the phone's real HTTP client; `net` is every one of them that left the phone. */
async function start({ up = false, places = {} as Record<string, object>, titles = {} as Record<string, string>, active = undefined as object | undefined, pcId = 'pc-a' } = {}) {
    const pc = Object.assign(fakePc(), { up, made: 0 });
    const { fetch, calls: net } = createRecordingFetch((call) =>
        call.url.endsWith('/api/chat/send') ? streamResponse(['data: {"type":"done","message_id":900,"content":"Yes."}\n\n']) : jsonResponse({ detail: 'not found' }, 404),
    );
    const http = createHttpClient({ baseUrl: 'https://pc-a.local:4243', fetch });
    pc.client.createSession = async () => ({ id: `new-${(pc.made += 1)}`, title: '', document_ids: [] }) as unknown as Session;
    pc.client.getSession = async (id) => ({ id, title: `Chat ${id}`, document_ids: [], ...(places[id] ?? CLOUD) }) as unknown as Session;
    const listed = Object.entries(titles).map(([id, title]) => ({ id, title, document_ids: [] }) as unknown as Session);
    pc.client.listSessions = async () => ({ sessions: listed, total: listed.length });
    pc.client.getMessages = async () => ({ messages: [], total: 0 });
    if (active) pc.client.getActiveModel = async () => active as ActiveModel;
    pc.client.sendMessage = http.sendMessage;
    await mountChat(withCloudConsent(pc.client, pcId) as FakeGaiaClient, <App />);
    await advance(5_000);
    return Object.assign(pc, { net, sent: () => net.map((c) => (JSON.parse(c.body as string) as { message: string }).message) });
}

/** Writes one message in each chat while the PC is away, and leaves for a screen that shows none of them. */
async function wrote(texts: Record<string, string[]>) {
    for (const [chat, lines] of Object.entries(texts)) {
        await go(chat ? `/chat/${chat}` : '/');
        for (const line of lines) await type(line);
    }
    await go('/settings');
}

describeNative('the cloud question for messages the phone sends', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        resetCloudConsentForTest();
        useChatAlertBannerStore.getState().dismiss();
        mockPage.setState({ path: '/' });
        await connect('pc-a');
    });
    afterEach(async () => {
        await act(async () => cancelConsentAsks());
        await quit();
        setNewChatChoices();
        jest.useRealTimers();
    });

    it('a typed message leaves the phone only after Continue', async () => {
        const pc = await start({ up: true });
        await go('/chat/a');
        await type('A1');
        await advance(2_000);
        expect(asks()).toHaveLength(1);
        expect(pc.net).toEqual([]);
        await proceed();
        expect(pc.sent()).toEqual(['A1']);
    });

    it('messages that waited while the PC was away leave only after Continue, and the question names their chat', async () => {
        const pc = await start();
        await wrote({ a: ['A1', 'A2'] });
        pc.up = true;
        await advance(POLLED_MS);
        expect(pc.net).toEqual([]);
        expect(screen.getByTestId('cloud-consent-chat', HIDDEN)).toHaveTextContent(/Chat a/);
        await proceed();
        await advance(POLLED_MS);
        expect(pc.sent()).toEqual(['A1', 'A2']);
    });

    it.each([
        ['messages that waited in a chat', '/chat/a', 'a'],
        ["a new chat's first message", '/', ''],
    ])('%s on the PC leave only after a yes to the provider that reads images', async (_what, path, chat) => {
        const active = { inference_remote: false, images_remote: true, images_provider: 'fireworks', images_provider_name: 'Fireworks AI' };
        const pc = await start({ up: !chat, places: { a: LOCAL, 'new-1': LOCAL }, active });
        if (chat) {
            await wrote({ [chat]: ['A1', 'A2'] });
            pc.up = true;
            await advance(POLLED_MS);
        } else {
            await go(path);
            await type('A1');
            await advance(2_000);
        }
        expect(pc.net).toEqual([]);
        expect(asks()).toHaveLength(1);
        expect(asks()[0]).toMatchObject({ forImages: { answeredHere: true }, place: { provider: 'fireworks' } });
        await proceed();
        await advance(POLLED_MS);
        expect(pc.sent()).toEqual(chat ? ['A1', 'A2'] : ['A1']);
    });

    it.each([
        ['that NPU model', 'gemma4-it-e4b-FLM', 0],
        ['another model', 'Qwen4', 1],
    ])("a new chat's first message with an image, beside an active NPU model, when the chat is made on %s", async (_which, effective_model, questions) => {
        const active = { model: 'gemma4-it-e4b-FLM', inference_remote: false, images_remote: false };
        const pc = await start({ up: true, places: { 'new-1': { ...LOCAL, effective_model } }, active });
        await go('/');
        await type('![a](/api/files/uploads/a1.png)');
        await advance(2_000);
        expect(asks()).toHaveLength(questions);
        expect(pc.net).toHaveLength(1 - questions);
    });

    it('Cancel from another screen keeps the message in its chat, says so there, and asks once', async () => {
        const pc = await start({ titles: { a: 'Chat a' } });
        await wrote({ a: ['A1', 'A2'], b: ['B1'] });
        pc.up = true;
        await advance(POLLED_MS);
        expect(asks()).toHaveLength(1);
        await cancel();
        expect(states('a')).toEqual(['A1:failed', 'A2:queued']);
        expect(undecided()).toEqual([]);
        expect(banner()).toMatchObject({ sessionId: 'a', event: 'notSent', title: "A message in \u2068Chat a\u2069 wasn't sent." });
        expect(banner()!.message).toBeUndefined();
        await advance(POLLED_MS);
        await advance(POLLED_MS);
        expect(asks()).toEqual([]);
        expect(states('b')).toEqual(['B1:queued']);
        expect(pc.net).toEqual([]);
    });

    it('what a Cancel held back asks again in its own chat, and goes by itself where the model is on the PC', async () => {
        const pc = await start({ places: { a: UNKNOWN, b: UNKNOWN, c: LOCAL } });
        await wrote({ a: ['A1'], b: ['B1'], c: ['C1'] });
        pc.up = true;
        await advance(POLLED_MS);
        await cancel();
        expect(asks()).toEqual([]);
        await go('/chat/c');
        await advance(2_000);
        expect(pc.sent()).toEqual(['C1']);
        await go('/chat/b');
        await advance(2_000);
        expect(asks()).toHaveLength(1);
        await proceed();
        expect(pc.sent()).toEqual(['C1', 'B1']);
        await go('/settings');
        pc.up = false;
        await advance(POLLED_MS);
        pc.up = true;
        await advance(POLLED_MS);
        // The declined one waits for the person, in any round.
        expect(asks()).toEqual([]);
        expect(states('a')).toEqual(['A1:failed']);
    });

    it('waiting messages of the open chat and of another ask one at a time, and one Cancel is enough for the other', async () => {
        const pc = await start({ places: { a: UNKNOWN, b: UNKNOWN } });
        await wrote({ a: ['A1'], b: ['B1'] });
        await go('/chat/b');
        pc.up = true;
        await advance(POLLED_MS);
        const asked: string[] = [];
        while (asks().length && asked.length < 3) {
            expect(asks()).toHaveLength(1);
            asked.push(asks()[0]!.chat!.id);
            await cancel();
        }
        // The open chat may still ask for itself; the one off screen never asks after a Cancel.
        expect([['b'], ['a', 'b']]).toContainEqual(asked);
        await advance(POLLED_MS);
        expect(asks()).toEqual([]);
        expect([...states('a'), ...states('b')].every((s) => /^(A1:(failed|queued)|B1:failed)$/.test(s))).toBe(true);
        expect([states('a').length, states('b').length]).toEqual([1, 1]);
        expect(undecided()).toEqual([]);
        expect(pc.net).toEqual([]);
    });

    it('a kill with the question open brings the message back as Not sent', async () => {
        await start({ up: true });
        await go('/chat/a');
        await type('A1');
        await advance(2_000);
        expect(asks()).toHaveLength(1);
        // The app is gone at once: nothing runs that would settle the message.
        const disk = await AsyncStorage.getItem('gaia:draft:unsent:pc-a');
        await quit();
        await act(async () => cancelConsentAsks());
        await AsyncStorage.setItem('gaia:draft:unsent:pc-a', disk!);
        const pc = await start({ up: true });
        await go('/chat/a');
        await advance(POLLED_MS);
        expect(states('a')).toEqual(['A1:failed']);
        expect(undecided()).toEqual([]);
        expect(asks()).toEqual([]);
        expect(pc.net).toEqual([]);
    });

    it('moving to another PC with the question open sends nothing there, and keeps the message for its own PC', async () => {
        const pc = await start();
        await wrote({ a: ['A1'] });
        pc.up = true;
        await advance(POLLED_MS);
        expect(asks()).toHaveLength(1);
        await connect('pc-b');
        await advance(POLLED_MS);
        expect(asks()).toEqual([]);
        expect(states('a')).toEqual([]);
        expect(banner()).toBeNull();
        expect(pc.net).toEqual([]);
        await connect('pc-a');
        await go('/chat/a');
        await advance(POLLED_MS);
        expect(states('a')).toEqual(['A1:failed']);
        expect(pc.net).toEqual([]);
    });

    it('dragging the sheet down at rest is Cancel, also where the buttons are scrolled out of view', async () => {
        const window = Dimensions.get('window');
        const device = Dimensions.get('screen');
        await act(async () => Dimensions.set({ window: { ...window, width: 320, height: 568 }, screen: { ...device, width: 320, height: 568 } }));
        try {
            const pc = await start();
            await wrote({ a: ['A1'] });
            await go('/chat/a');
            pc.up = true;
            await advance(POLLED_MS);
            expect(asks()).toHaveLength(1);
            for (const [box, height] of [['sheet-title-box', 210], ['sheet-footer', 185], ['sheet-content', 700]] as const)
                await fireEvent(screen.getByTestId(box, HIDDEN), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });
            expect(within(screen.getByTestId('sheet-scroll', HIDDEN)).getByTestId('cloud-consent-continue', HIDDEN)).toBeTruthy();

            const sheet = mockPans.filter((p) => p.activeOffsetY === 8).at(-1)!;
            await act(async () => {
                sheet.onUpdate({ translationY: 200 });
                sheet.onDeactivate({ velocityY: 0 });
            });
            await advance(2_000);

            expect(asks()).toEqual([]);
            expect(screen.queryByTestId('cloud-consent-continue', HIDDEN)).toBeNull();
            expect(states('a')).toEqual(['A1:failed']);
            // The unsent row's own words for a message held back by Cancel, the button's and the drag's alike.
            expect(screen.getByText(t('mobileApp.cloudConsent.jobStopped'), HIDDEN)).toBeTruthy();
            await advance(POLLED_MS);
            expect(asks()).toEqual([]);
            expect(undecided()).toEqual([]);
            expect(pc.net).toEqual([]);
        } finally {
            await act(async () => Dimensions.set({ window, screen: device }));
        }
    });

    it("a new chat's first message goes back in the box when it is declined", async () => {
        const pc = await start({ up: true });
        await type('N1');
        await advance(2_000);
        expect(asks()).toHaveLength(1);
        await cancel();
        expect(screen.getByTestId('composer-input').props.value).toBe('N1');
        expect(screen.getByText(t('mobileApp.cloudConsent.jobStopped'))).toBeTruthy();
        expect(undecided()).toEqual([]);
        expect(asks()).toEqual([]);
        expect(pc.net).toEqual([]);
        expect((await readNewChatDraft('pc-a')).text).toBe('N1');
    });

    it("a waiting new chat's first message declined from another screen stays in line on the start page", async () => {
        const pc = await start();
        await wrote({ '': ['N1', 'N2'] });
        pc.up = true;
        await advance(POLLED_MS);
        expect(asks()).toHaveLength(1);
        await cancel();
        await advance(POLLED_MS);
        expect(states('')).toEqual(['N1:failed', 'N2:failed']);
        expect(banner()).toMatchObject({ sessionId: null, event: 'notSent' });
        expect(undecided()).toEqual([]);
        expect(pc.made).toBe(1);
        expect(pc.net).toEqual([]);
    });
});
