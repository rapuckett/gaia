// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { Platform, View } from 'react-native';
import { create } from 'zustand';

import type { CreateSessionRequest, Session } from '@/api/client.types';
import { readNewChatChoices, setNewChatChoices } from '@/features/composer/newChatChoices';
import { useNextChatDocs } from '@/features/documents';
import { NewChatScreen } from '@/features/new-chat';
import { GateReachProvider } from '@/features/setup/gateReach';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { readUnsent, writeUnsent } from '@/state/unsentMessages';
import { advance, CHAT, fakePc, mountChat, quit, READY, STARTING, type } from '@/test-support/unsentChat';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const POLLED_MS = 31_000;
const opts = { includeHiddenElements: true };
const notSent = () => screen.queryAllByText(t('queue.notSentBare'));
const box = () => screen.getByTestId('composer-input').props.value;
const connect = (id: string) => act(async () => useConnectionStore.getState().setConnection({ baseUrl: `https://${id}.local:4243`, pcId: id }));
const isOn = () => screen.queryAllByRole('switch', { name: /Private/, checked: true, ...opts }).length > 0;
/** In the + menu, as a person reads and turns it. */
const inMenu = async (press: boolean) => {
    await fireEvent.press(screen.getByTestId('composer-attach', opts));
    await advance(1_000);
    if (press) await fireEvent.press(screen.getByRole('switch', { name: /Private/, ...opts }));
    const on = isOn();
    if (screen.queryByText('Cancel', opts)) await fireEvent.press(screen.getByText('Cancel', opts));
    await advance(1_000);
    return on;
};
const shownPrivate = () => inMenu(false);
const setPrivate = async (on: boolean) => {
    if ((await shownPrivate()) !== on) await inMenu(true);
    expect(await shownPrivate()).toBe(on);
};

type Page = '/' | '/settings' | '/new' | 'both' | 'both, the other way round';
const usePage = create<{ page: Page }>(() => ({ page: '/' }));
const go = async (page: Page) => {
    await act(async () => usePage.setState({ page }));
    await advance(1_000);
};

/** The start page and New chat are two screens, as in the app; a covered one is frozen there, and gone here. */
function App() {
    const page = usePage((s) => s.page);
    return (
        <GateReachProvider value={null}>
            <PcReachHost />
            {page.startsWith('both') ? (
                (page === 'both' ? ['start', 'new'] : ['new', 'start']).map((id) => (
                    <View key={id} testID={id}>
                        <NewChatScreen onOpen={jest.fn()} onChooseDocuments={jest.fn()} />
                    </View>
                ))
            ) : page === '/settings' ? null : <NewChatScreen key={page} onOpen={jest.fn()} onChooseDocuments={jest.fn()} />}
        </GateReachProvider>
    );
}

async function start({ confirms = true } = {}) {
    const pc = Object.assign(fakePc(), { up: false, made: [] as CreateSessionRequest[] });
    pc.client.createSession = async (request = {}) => {
        pc.made.push(request);
        return { id: pc.made.length === 1 ? CHAT : `chat-${pc.made.length}`, title: 'A chat', document_ids: [], ...(confirms && { private: request.private }) } as unknown as Session;
    };
    const show = async () => {
        await mountChat(pc.client, <App />);
        await advance(5_000);
    };
    await show();
    return { pc, show };
}

const texts = (pc: Awaited<ReturnType<typeof start>>['pc']) => pc.client.sent.map((s) => s.message);

describeNative('the choices of a new chat whose first message waits', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        usePage.setState({ page: '/' });
        await connect('pc-a');
    });
    afterEach(async () => {
        await quit();
        setNewChatChoices();
        jest.useRealTimers();
    });

    it('stay with it when New chat is opened by way of Settings', async () => {
        const { pc } = await start();
        await setPrivate(true);
        await type('First');
        await go('/settings');
        await go('/new');
        expect(await shownPrivate()).toBe(true);
        pc.up = true;
        await advance(POLLED_MS);
        expect(pc.made).toEqual([expect.objectContaining({ private: true })]);
        expect(texts(pc)).toEqual(['First']);
        expect(readNewChatChoices()).toEqual({ private: false, internet: true, mode: 'ask', documents: [], folder: null });
    });

    it('survive a killed app', async () => {
        const { pc, show } = await start();
        await type('First');
        await act(async () => setNewChatChoices({ private: true, internet: false, mode: 'auto', documents: ['d1'], folder: '/work' }));
        await quit();
        setNewChatChoices();
        const applied: unknown[] = [];
        pc.client.setPermissionMode = async (_id, mode) => void applied.push(mode) as never;
        pc.client.setInternet = async (_id, on) => void applied.push(on) as never;
        usePage.setState({ page: '/new' });
        pc.up = true;
        await show();
        await advance(POLLED_MS);
        expect(texts(pc)).toEqual([]);
        await fireEvent.press(screen.getByLabelText(t('queue.sendAgainAria', { text: 'First' })));
        await advance(5_000);
        expect(pc.made).toEqual([{ private: true, document_ids: ['d1'], folders: ['/work'] }]);
        expect(applied).toEqual(['auto', false]);
        expect(texts(pc)).toEqual(['First']);
    });

    it.each([
        ['off', [false], false],
        ['off and on again', [false, true], true],
    ])('follow the switch turned %s while it waits', async (_name, turns, asked) => {
        const { pc } = await start();
        await setPrivate(true);
        await type('First');
        for (const on of turns) await setPrivate(on);
        expect(await shownPrivate()).toBe(asked);
        pc.up = true;
        await advance(POLLED_MS);
        expect(pc.made).toEqual([expect.objectContaining({ private: asked })]);
        expect(texts(pc)).toEqual(['First']);
    });

    it('give its documents to no other chat, nor to another PC', async () => {
        const { pc } = await start();
        await act(async () => useNextChatDocs.getState().add(['d1']));
        await type('First');
        await connect('pc-b');
        await advance(1_000);
        expect(readNewChatChoices().documents).toEqual([]);
        await connect('pc-a');
        await advance(1_000);
        expect(readNewChatChoices().documents).toEqual(['d1']);
        pc.up = true;
        await advance(POLLED_MS);
        await fireEvent.press(screen.getByLabelText(t('queue.sendAgainAria', { text: 'First' })));
        await advance(5_000);
        await go('/new');
        await type('Second');
        await advance(5_000);
        expect(pc.made.map((m) => m.document_ids)).toEqual([['d1'], []]);
    });

    it('hold it back when the PC does not confirm that the chat is private', async () => {
        const { pc } = await start({ confirms: false });
        await setPrivate(true);
        await type('First');
        pc.up = true;
        await advance(POLLED_MS);
        await advance(POLLED_MS);
        expect(pc.made).toHaveLength(1);
        expect(texts(pc)).toEqual([]);
        expect(notSent()).toHaveLength(1);
        expect(screen.getByText(t('mobileApp.newChat.notPrivate'))).toBeTruthy();
        expect(readNewChatChoices().private).toBe(true);
    });

    it.each(['auto', 'full_access'] as const)('run in Ask, as shown, on a PC whose chats start in %s', async (mode) => {
        const { pc } = await start();
        const order: string[] = [];
        pc.client.getPermissions = async (id) => ({ session_id: id, mode, grants: [] });
        pc.client.setPermissionMode = async (id, next) => {
            order.push(`mode:${next}`);
            return { session_id: id, mode: next, grants: [] };
        };
        const send = pc.client.sendMessage;
        pc.client.sendMessage = (...args) => {
            order.push('send');
            return send(...args);
        };
        await type('First');
        pc.up = true;
        await advance(POLLED_MS);
        expect(order).toEqual(['mode:ask', 'send']);
    });

    it('come back to the page with the text taken out of the line', async () => {
        const { pc } = await start();
        await setPrivate(true);
        await type('First');
        await fireEvent.press(screen.getByLabelText(t('queue.editAria', { text: 'First' })));
        await advance(1_000);
        expect(box()).toBe('First');
        expect(await shownPrivate()).toBe(true);
        pc.up = true;
        await advance(POLLED_MS);
        await fireEvent.press(screen.getByTestId('composer-send'));
        await advance(5_000);
        expect(pc.made).toEqual([expect.objectContaining({ private: true })]);
        expect(await shownPrivate()).toBe(false);
    });

    it.each([
        ['both', 'start'],
        ['both', 'new'],
        ['both, the other way round', 'start'],
        ['both, the other way round', 'new'],
    ] as const)('go to the page that takes the text back, and the other gets its own (mounted: %s, taken on: %s)', async (page, takes) => {
        const { pc } = await start();
        await go(page);
        const on = (id: string) => within(screen.getByTestId(id));
        const turn = async (id: string, name: RegExp) => {
            await fireEvent.press(on(id).getByTestId('composer-attach', opts));
            await advance(1_000);
            await fireEvent.press(screen.getByRole('switch', { name, ...opts }));
            if (screen.queryByText('Cancel', opts)) await fireEvent.press(screen.getByText('Cancel', opts));
            await advance(1_000);
        };
        const shows = (id: string) => ({ private: on(id).queryByTestId('private-chip', opts) !== null, internet: on(id).queryByTestId('internet-chip', opts) === null });
        await turn('start', /Private/);
        await turn('new', /^Internet/);
        await fireEvent.changeText(on('start').getByTestId('composer-input'), 'First');
        await fireEvent.press(on('start').getByTestId('composer-send'));
        await advance(1_000);
        const waiting = { private: true, internet: true };
        expect([shows('start'), shows('new')]).toEqual([waiting, waiting]);
        await fireEvent.press(on(takes).getByLabelText(t('queue.editAria', { text: 'First' })));
        await advance(1_000);
        expect(on(takes).getByTestId('composer-input').props.value).toBe('First');
        expect(shows('start')).toEqual(waiting);
        expect(shows('new')).toEqual(takes === 'new' ? waiting : { private: false, internet: false });
        pc.up = true;
        await advance(POLLED_MS);
        await fireEvent.press(on(takes).getByTestId('composer-send'));
        await advance(5_000);
        expect(pc.made).toEqual([expect.objectContaining({ private: true })]);
        expect(shows(takes)).toEqual({ private: false, internet: true });
    });

    it('are each page\'s own while nothing waits', async () => {
        const { pc } = await start();
        pc.up = true;
        await advance(POLLED_MS);
        await setPrivate(true);
        await go('/new');
        expect(await shownPrivate()).toBe(false);
        await type('First');
        await advance(5_000);
        expect(pc.made).toEqual([expect.objectContaining({ private: false })]);
    });

    it('keep a document picked while the chat is being made for the next chat', async () => {
        const { pc } = await start();
        const make = pc.client.createSession;
        let release = () => {};
        pc.client.createSession = async (request) => {
            await new Promise<void>((done) => (release = done));
            return make(request);
        };
        await act(async () => useNextChatDocs.getState().add(['d1']));
        await type('First');
        pc.up = true;
        await advance(POLLED_MS);
        await act(async () => useNextChatDocs.getState().add(['d2']));
        await act(async () => release());
        await advance(5_000);
        expect(pc.made.map((m) => m.document_ids)).toEqual([['d1']]);
        expect(readNewChatChoices().documents).toEqual(['d2']);
    });

    it('do not join a chat being made on the other page under other switches', async () => {
        const { pc } = await start();
        pc.up = true;
        await advance(POLLED_MS);
        const send = pc.client.sendMessage;
        const went: string[] = [];
        pc.client.sendMessage = (chat, ...args) => {
            went.push(`${chat}:${args[0]}`);
            return send(chat, ...args);
        };
        const make = pc.client.createSession;
        let release = () => {};
        pc.client.createSession = async (request) => {
            await new Promise<void>((done) => (release = done));
            return make(request);
        };
        await type('Open');
        pc.client.createSession = make;
        pc.status = STARTING;
        await advance(POLLED_MS);
        await go('/new');
        await setPrivate(true);
        await type('Secret');
        await act(async () => release());
        await advance(5_000);
        expect(texts(pc)).toEqual(['Open']);
        pc.status = READY;
        await advance(POLLED_MS);
        expect(pc.made.map((m) => m.private)).toEqual([false, true]);
        expect(went).toEqual([`${CHAT}:Open`, 'chat-2:Secret']);
    });

    it.each([
        ['missing', undefined],
        ['unreadable', { private: 'yes' }],
    ])('when %s, put the text back in the box instead of sending it', async (_name, newChat) => {
        const first = await start();
        await type('First');
        await quit();
        const saved = await readUnsent('pc-a');
        writeUnsent('pc-a', { ...saved, newChat });
        first.pc.up = true;
        await first.show();
        await advance(POLLED_MS);
        expect(box()).toBe('First');
        expect(notSent()).toHaveLength(0);
        expect(first.pc.made).toEqual([]);
        await quit();
        await first.show();
        expect(box()).toBe('First');
    });
});
