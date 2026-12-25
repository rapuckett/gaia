// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform, TextInput } from 'react-native';

import type { Session } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { ChatScreen } from '@/features/chat/ChatScreen';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { pickDocuments } from '@/features/composer/pickFiles';
import { translator } from '@/i18n/useT';
import { undecidedOf } from '@/state/undecidedSends';
import { useConnectionStore } from '@/state/connection';
import { advance, CHAT, fakePc, mountChat, quit, READY, STARTING, type, type FakePc } from '@/test-support/unsentChat';

import { useNewChatSwitches } from '@/features/composer/newChatChoices';

import { NewChatScreen } from './NewChatScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/features/chat/header', () => ({ ChatHeader: () => null }));
jest.mock('@/features/composer/pickFiles', () => ({ ...jest.requireActual('@/features/composer/pickFiles'), pickDocuments: jest.fn() }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const NEXT_STATUS_MS = 31_000;
/** The cards that wait, under the one line that says so. */
const waits = () => (screen.queryByText(t('queue.starting')) ? screen.getAllByTestId(/^queued-remove-/) : []);
const sent = (pc: FakePc) => pc.client.sent.map((s) => s.message);
const box = () => screen.getByTestId('composer-input').props.value;
const rowAction = (key: 'queue.editAria' | 'queue.removeAria' | 'queue.sendAgainAria', text: string) => screen.getByLabelText(t(key, { text }));

/** As the app does: the chat takes the screen once it opens. */
function Screens({ onOpen }: { onOpen(id: string): void }) {
    const [chat, setChat] = useState<string | null>(null);
    if (chat) return <ChatScreen sessionId={chat} />;
    return <NewChatScreen onOpen={(id) => { onOpen(id); setChat(id); }} onChooseDocuments={jest.fn()} />;
}

/** Runs each test with its own clock and an empty phone, paired with one PC. */
function onThePhone() {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-a.local:4243', pcId: 'pc-a' });
    });
    afterEach(async () => {
        await quit();
        jest.useRealTimers();
    });
}

/** `made` counts the chats created; `refuse` fails the next ones. */
async function open(status = STARTING) {
    const pc = Object.assign(fakePc(), { made: 0, refuse: null as Error | null });
    pc.status = status;
    pc.client.createSession = async () => {
        if (pc.refuse) throw pc.refuse;
        pc.made += 1;
        return { id: CHAT, title: 'A chat', document_ids: [] } as unknown as Session;
    };
    const opened = jest.fn();
    const show = () => mountChat(pc.client, <Screens onOpen={opened} />);
    await show();
    return { pc, opened, show };
}

const asked = (pc: FakePc) => pc.saved.filter((row) => row.role === 'user').map((row) => row.content);

describeNative('messages for a new chat while GAIA is starting', () => {
    onThePhone();

    it('wait in one line and make one chat, the first message first, once each', async () => {
        const { pc, opened } = await open();
        await type('First');
        await type('Second');
        expect(box()).toBe('');
        expect(waits()).toHaveLength(2);
        expect(pc.made).toBe(0);
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        expect(pc.made).toBe(1);
        expect(opened).toHaveBeenCalledWith(CHAT);
        expect(sent(pc)).toEqual(['First', 'Second']);
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toHaveLength(2);
    });

    it('take the place of the example chips, which come back once none is left', async () => {
        const { pc } = await open(READY);
        await advance(2000);
        const chips = () => screen.queryByTestId('try-chips', { includeHiddenElements: true });
        expect(screen.getByTestId('try-chips')).toBeTruthy();
        await act(async () => void useComposerQueueStore.setState({ byChat: { '': [{ id: 1, text: 'First', state: 'failed' }, { id: 2, text: 'Second', state: 'failed' }] } }));
        expect(screen.queryByTestId('try-chips')).toBeNull();
        await advance(1000);
        expect(chips()).toBeNull();
        await fireEvent.press(rowAction('queue.removeAria', 'First'));
        await advance(1000);
        expect(chips()).toBeNull();
        await fireEvent.press(rowAction('queue.removeAria', 'Second'));
        await advance(1000);
        expect(screen.getByTestId('try-chips')).toBeTruthy();
        expect(pc.made).toBe(0);
    });

    it('keep the page as it was sent until the chat has taken over, then give it back', async () => {
        const pc = fakePc();
        pc.status = STARTING;
        pc.client.createSession = async () => ({ id: CHAT, title: 'A chat', document_ids: [] }) as unknown as Session;
        const opened = jest.fn();
        let leave: () => void = () => undefined;
        const onLeft = (then: () => void) => {
            leave = then;
            return () => undefined;
        };
        await mountChat(pc.client, <NewChatScreen onOpen={opened} onLeft={onLeft} onChooseDocuments={jest.fn()} />);
        await type('First');
        await type('Second');
        const greeting = () => screen.queryByTestId('start-eyes', { includeHiddenElements: true }) ?? screen.queryByRole('header');
        expect(greeting()).not.toBeNull();
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        expect(opened).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('opening-message')).toBeTruthy();
        expect(greeting()).toBeNull();
        const second = () => screen.queryByLabelText(t('queue.removeAria', { text: 'Second' }));
        // The card stays where it was, though the message is already in the chat's own line.
        expect(second()).not.toBeNull();
        expect(sent(pc)).toEqual(['First']);
        expect(useComposerQueueStore.getState().byChat[CHAT]).toMatchObject([{ text: 'Second', state: 'queued' }]);
        expect(useComposerQueueStore.getState().byChat[''] ?? []).toEqual([]);
        await act(async () => leave());
        await advance(1_000);
        expect(greeting()).not.toBeNull();
        expect(second()).toBeNull();
        expect(opened).toHaveBeenCalledTimes(1);
    });

    it.each([false, true])('leave the greeting whole or gone, never half covered (Private on: %s)', async (isPrivate) => {
        await open();
        const size = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } });
        const greeting = () => screen.getByTestId('new-chat-greeting', { includeHiddenElements: true });
        const gone = () => greeting().props.importantForAccessibility === 'no-hide-descendants';
        await fireEvent(screen.getByTestId('new-chat-greeting-text'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 88 } } });
        await size('screen-room', 436);
        // Private shows a chip of its own above the row, so the footer is taller.
        const extra = isPrivate ? 40 : 0;
        await size('new-chat-footer', 138 + extra);
        expect(gone()).toBe(false);
        await type('First');
        if (isPrivate) await act(async () => useNewChatSwitches.setState({ private: true }));
        await size('new-chat-footer', 300 + extra);
        expect(gone()).toBe(isPrivate);
        await size('new-chat-footer', 340 + extra);
        expect(gone()).toBe(true);
        await fireEvent.press(rowAction('queue.removeAria', 'First'));
        await size('new-chat-footer', 138);
        expect(gone()).toBe(false);
    });

    it('count the notices above the greeting when deciding whether it fits', async () => {
        await open();
        const size = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } });
        const gone = () => screen.getByTestId('new-chat-greeting', { includeHiddenElements: true }).props.importantForAccessibility === 'no-hide-descendants';
        await size('new-chat-greeting-text', 88);
        await size('screen-room', 436);
        await type('First');
        await size('new-chat-footer', 300);
        expect(gone()).toBe(false);
        await size('new-chat-notices', 90);
        expect(gone()).toBe(true);
        await size('new-chat-notices', 0);
        expect(gone()).toBe(false);
    });

    it.each([true, false])('keep the keyboard as the chat opens (cursor in the box: %s)', async (inBox) => {
        const { focus } = TextInput.prototype as unknown as { focus: jest.Mock };
        const { pc, opened } = await open();
        await type('First');
        if (inBox) await fireEvent(screen.getByTestId('composer-input'), 'focus');
        focus.mockClear();
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        expect(opened).toHaveBeenCalledWith(CHAT);
        expect(focus).toHaveBeenCalledTimes(inBox ? 1 : 0);
        // iOS moves the keyboard over as the box appears; a later focus() lets it start closing first.
        expect(!!screen.getByTestId('composer-input').props.autoFocus).toBe(inBox);
        await fireEvent(screen.getByTestId('composer-input'), 'blur');
    });

    it('can be edited and removed, and the box stays open', async () => {
        const { pc } = await open();
        await type('First');
        await type('Second');
        await fireEvent.press(rowAction('queue.removeAria', 'First'));
        await fireEvent.press(rowAction('queue.editAria', 'Second'));
        await advance(10);
        expect(box()).toBe('Second');
        expect(waits()).toHaveLength(0);
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        expect(pc.made).toBe(0);
    });

    it('all stay in order with the reason when the chat cannot be made, and Send again sends each once', async () => {
        const { pc } = await open();
        await type('First');
        await type('Second');
        await fireEvent.changeText(screen.getByTestId('composer-input'), 'Still typing');
        pc.refuse = new GaiaApiError(500, 'database is locked');
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual([]);
        expect(screen.getAllByText(/^(First|Second)$/).map((row) => row.props.children)).toEqual(['First', 'Second']);
        expect(screen.getAllByText('database is locked')).toHaveLength(1);
        expect(screen.getAllByText(t('queue.notSentBare'))).toHaveLength(2);
        expect(screen.getByText(t('newChat.firstNotSent'))).toBeTruthy();
        expect(box()).toBe('Still typing');
        pc.refuse = null;
        await fireEvent.press(rowAction('queue.sendAgainAria', 'First'));
        await advance(5000);
        expect(pc.made).toBe(1);
        expect(sent(pc)).toEqual(['First', 'Second']);
        expect(box()).toBe('Still typing');
    });

    describe('when the line drops after the chat is made and before the PC answers', () => {
        /** The chat is made, then the PC goes away as the first message is on its way. */
        async function drop(taken: boolean) {
            const opening = await open();
            const { pc } = opening;
            pc.saved.splice(0);
            const make = pc.client.createSession;
            pc.client.createSession = async (...args) => {
                const session = await make(...args);
                pc.up = false;
                pc.takesSilently = taken;
                return session;
            };
            await type('First');
            await type('Second');
            pc.status = READY;
            await advance(NEXT_STATUS_MS);
            expect(pc.made).toBe(1);
            expect(opening.opened).toHaveBeenCalledWith(CHAT);
            expect(sent(pc)).toEqual(['First']);
            pc.up = true;
            pc.takesSilently = false;
            await advance(NEXT_STATUS_MS);
            return pc;
        }
        it('and the PC has the message: the chat shows it once and the second follows', async () => {
            const pc = await drop(true);
            await advance(NEXT_STATUS_MS);
            expect(asked(pc)).toEqual(['First', 'Second']);
            expect(sent(pc)).toEqual(['First', 'Second']);
            expect(screen.queryByText(t('queue.notSentBare'))).toBeNull();
            expect(screen.getAllByText('First')).toHaveLength(1);
        });

        it('and the PC does not have it: Not sent in that chat, the second behind it, and Send again makes no other chat', async () => {
            const pc = await drop(false);
            expect(sent(pc)).toEqual(['First']);
            expect(screen.getAllByText(t('queue.notSentBare'))).toHaveLength(1);
            expect(screen.getAllByText(/^(First|Second)$/).map((row) => row.props.children)).toEqual(['First', 'Second']);
            await fireEvent.press(rowAction('queue.sendAgainAria', 'First'));
            await advance(5000);
            expect(pc.made).toBe(1);
            expect(asked(pc)).toEqual(['First', 'Second']);
        });

        it('and the app is closed meanwhile: the message is kept in that chat only', async () => {
            const { pc, show } = await open();
            pc.client.sendMessage = async function* () {
                await new Promise(() => {});
            };
            await type('First');
            await type('Second');
            pc.status = READY;
            await advance(NEXT_STATUS_MS);
            await quit();
            await show();
            await advance(10);
            expect(screen.queryByText('First')).toBeNull();
            expect(rowAction('queue.sendAgainAria', 'Second')).toBeTruthy();
            expect(undecidedOf(CHAT).map((s) => s.text)).toEqual(['First']);
        });
    });

    it('stay when the first turn is refused, and none has gone out twice', async () => {
        const { pc, opened } = await open();
        await type('First');
        await type('Second');
        pc.refuseWith = new GaiaApiError(400, 'The message was refused.');
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual(['First']);
        expect(screen.getByText('The message was refused.')).toBeTruthy();
        expect(opened).not.toHaveBeenCalled();
        expect(screen.getAllByText(/^(First|Second)$/)).toHaveLength(2);
    });

    it('come back as Not sent after quitting, and go out only when asked', async () => {
        const { pc, show } = await open();
        await type('First');
        await type('Second');
        await quit();
        pc.status = READY;
        await show();
        await advance(NEXT_STATUS_MS);
        expect(pc.made).toBe(0);
        expect(screen.getAllByText(t('queue.notSentBare'))).toHaveLength(2);
        await fireEvent.press(rowAction('queue.sendAgainAria', 'First'));
        await advance(5000);
        expect(sent(pc)[0]).toBe('First');
        expect(pc.made).toBe(1);
    });

    it('sent while the chat is being made follow the first, and text still in the box goes along', async () => {
        const { pc } = await open();
        const make = pc.client.createSession;
        let release = () => {};
        pc.client.createSession = async (...args) => {
            await new Promise<void>((done) => (release = done));
            return make(...args);
        };
        await type('First');
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        await type('Second');
        await fireEvent.changeText(screen.getByTestId('composer-input'), 'Still typing');
        expect(sent(pc)).toEqual([]);
        release();
        await advance(5000);
        expect(pc.made).toBe(1);
        expect(sent(pc)).toEqual(['First', 'Second']);
        expect(box()).toBe('Still typing');
    });

    it('come back when the app closes while the chat is being made', async () => {
        const { pc, show } = await open();
        pc.client.createSession = () => new Promise<Session>(() => {});
        await type('First');
        await type('Second');
        pc.status = READY;
        await advance(NEXT_STATUS_MS);
        await quit();
        await show();
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual([]);
        expect(screen.getAllByText(/^(First|Second)$/).map((row) => row.props.children)).toEqual(['First', 'Second']);
        expect(screen.getAllByText(t('queue.notSentBare'))).toHaveLength(2);
    });

    it('do not go to another chat that is opened meanwhile', async () => {
        const { pc } = await open();
        await type('First');
        await screen.unmount();
        pc.status = READY;
        await mountChat(pc.client, <ChatScreen sessionId={CHAT} />);
        await type('For this chat');
        await type('And this');
        await advance(NEXT_STATUS_MS);
        expect(sent(pc)).toEqual(['For this chat', 'And this']);
    });
});

describeNative('the first message of a new chat', () => {
    onThePhone();

    /** Sends the texts while the chat is being made; then the line drops, and comes back after a while. */
    async function drop(taken: boolean, texts: string[], typed = '', before?: () => Promise<void>) {
        const { pc, opened } = await open(READY);
        await advance(1000);
        pc.saved.splice(0);
        await before?.();
        const make = pc.client.createSession;
        let release = () => {};
        pc.client.createSession = async (...args) => {
            await new Promise<void>((done) => (release = done));
            const session = await make(...args);
            pc.up = false;
            pc.takesSilently = taken;
            return session;
        };
        for (const text of texts) await type(text);
        if (typed) await fireEvent.changeText(screen.getByTestId('composer-input'), typed);
        release();
        await advance(2000);
        expect(pc.made).toBe(1);
        expect(opened).toHaveBeenCalledWith(CHAT);
        expect(sent(pc)).toHaveLength(1);
        pc.up = true;
        pc.takesSilently = false;
        await advance(NEXT_STATUS_MS);
        await advance(NEXT_STATUS_MS);
        return pc;
    }

    it('is shown once when the line dropped but the PC has it', async () => {
        const pc = await drop(true, ['First'], 'Still typing');
        expect(sent(pc)).toEqual(['First']);
        expect(asked(pc)).toEqual(['First']);
        expect(screen.getAllByText('First')).toHaveLength(1);
        expect(screen.queryByText(t('queue.notSentBare'))).toBeNull();
        expect(box()).toBe('Still typing');
    });

    it('is Not sent in its own chat when the PC does not have it, and Send again makes no other chat', async () => {
        const pc = await drop(false, ['First'], 'Still typing');
        expect(screen.getAllByText(t('queue.notSentBare'))).toHaveLength(1);
        expect(box()).toBe('Still typing');
        await fireEvent.press(rowAction('queue.sendAgainAria', 'First'));
        await advance(5000);
        expect(pc.made).toBe(1);
        expect(asked(pc)).toEqual(['First']);
    });

    it('goes before a second one held meanwhile, when the PC has it', async () => {
        const pc = await drop(true, ['First', 'Second']);
        expect(sent(pc)).toEqual(['First', 'Second']);
        expect(asked(pc)).toEqual(['First', 'Second']);
    });

    it('holds back a second one held meanwhile until it is sent again, when the PC does not have it', async () => {
        const pc = await drop(false, ['First', 'Second']);
        expect(sent(pc)).toEqual(['First']);
        expect(screen.getAllByText(/^(First|Second)$/).map((row) => row.props.children)).toEqual(['First', 'Second']);
        await fireEvent.press(rowAction('queue.sendAgainAria', 'First'));
        await advance(5000);
        expect(pc.made).toBe(1);
        expect(asked(pc)).toEqual(['First', 'Second']);
    });

    it('keeps its attached file when it is Not sent, and Send again sends the file too', async () => {
        jest.mocked(pickDocuments).mockResolvedValue([{ uri: 'blob:costs', name: 'costs.pdf', blob: new Blob(['x']) }]);
        const pc = await drop(false, ['First'], '', async () => {
            await fireEvent.press(screen.getByTestId('composer-attach'));
            await advance(1000);
            await fireEvent.press(screen.getByTestId('composer-menu-file'));
            await advance(2000);
        });
        const [first] = sent(pc);
        expect(first).toContain('costs.pdf');
        expect(screen.getAllByText(/costs\.pdf/).length).toBeGreaterThan(0);
        await fireEvent.press(screen.getByLabelText(new RegExp(`^${t('queue.sendAgain')}.*First`)));
        await advance(5000);
        expect(asked(pc)).toEqual([first]);
    });

    it('comes back in its chat only when the app closes before the PC answers', async () => {
        const { pc, show } = await open(READY);
        await advance(1000);
        pc.client.sendMessage = async function* () {
            await new Promise(() => {});
        };
        await type('First');
        await advance(1000);
        await quit();
        await show();
        await advance(1000);
        expect(box()).toBe('');
        expect(screen.queryByText('First')).toBeNull();
        expect(undecidedOf(CHAT).map((s) => s.text)).toEqual(['First']);
    });

    it('comes back in the box when the app closes while its chat is being made', async () => {
        const { pc, show } = await open(READY);
        await advance(1000);
        pc.client.createSession = () => new Promise<Session>(() => {});
        await type('First');
        await type('Second');
        await quit();
        await show();
        await advance(1000);
        expect(box()).toBe('First');
        expect(rowAction('queue.sendAgainAria', 'Second')).toBeTruthy();
        expect(undecidedOf(CHAT)).toEqual([]);
    });

    it.each([
        ['the PC refuses it', (pc: FakePc) => void (pc.refuseWith = new GaiaApiError(400, 'The message was refused.')), 1],
        ['the chat cannot be made', (pc: FakePc & { refuse: Error | null }) => void (pc.refuse = new GaiaApiError(500, 'database is locked')), 0],
    ])('goes back in the box when %s', async (_why, fail, made) => {
        const { pc, opened } = await open(READY);
        await advance(1000);
        fail(pc);
        await type('First');
        await advance(2000);
        expect(pc.made).toBe(made);
        expect(box()).toBe('First');
        expect(opened).not.toHaveBeenCalled();
        expect(undecidedOf(CHAT)).toEqual([]);
    });
});
