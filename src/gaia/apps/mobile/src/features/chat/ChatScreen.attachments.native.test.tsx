// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { create } from 'zustand';

import type { Session, UploadedFile, UploadOptions } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { PageShown } from '@/features/composer/pageShown';
import type { PickedFile } from '@/features/composer/pickFiles';
import { NewChatScreen } from '@/features/new-chat/NewChatScreen';
import { FakeSpeech } from '@/features/voice/fakeSpeech';
import { SpeechOverride } from '@/features/voice/speech';
import { translator } from '@/i18n/useT';
import { useAttachmentStore } from '@/state/attachments';
import { useConnectionStore } from '@/state/connection';
import { markChatGone } from '@/state/undecidedSends';
import { advance, CHAT, fakePc, mountChat, quit, type, type FakePc } from '@/test-support/unsentChat';

import { ChatScreen } from './ChatScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('./header', () => ({ ChatHeader: () => null }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));
jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
jest.mock('@/features/voice/useMicAccess', () => ({ useMicAccess: () => ({ ask: async () => 'granted', element: null }) }));
let mockPick: (files: PickedFile[]) => void = () => undefined;
jest.mock('@/features/composer/AttachButton', () => ({
    AttachButton: ({ attach }: { attach: { onPick(files: PickedFile[]): void } }) => {
        mockPick = attach.onPick;
        return null;
    },
}));

const t = translator('en');
const OTHER = 'chat-2';
const session = (id: string): Session => ({ id, title: id, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', model: '', system_prompt: null, message_count: 2, document_ids: [] });

const usePage = create<{ chat: string | null; shown: boolean }>(() => ({ chat: CHAT, shown: true }));
const speech = { current: new FakeSpeech() };
function Page() {
    const { chat, shown } = usePage();
    return (
        <SpeechOverride.Provider value={{ speech: speech.current, os: 'ios' }}>
            <PageShown.Provider value={shown}>
                {chat ? <ChatScreen sessionId={chat} /> : <NewChatScreen onOpen={(id) => usePage.setState({ chat: id })} onChooseDocuments={jest.fn()} />}
            </PageShown.Provider>
        </SpeechOverride.Provider>
    );
}
const go = async (chat: string | null) => {
    await act(async () => usePage.setState({ chat }));
    await advance(0);
};

interface Upload {
    name: string;
    signal: AbortSignal;
    progress(sent: number, total: number): void;
    done(): Promise<void>;
    refuse(): Promise<void>;
}

/** A PC with two chats whose uploads end when the test says. */
async function open(chat: string | null = CHAT): Promise<FakePc & { uploads: Upload[] }> {
    const uploads: Upload[] = [];
    const pc = Object.assign(fakePc(), { uploads });
    pc.client.getSession = async (id) => session(id);
    pc.client.createSession = async () => session(CHAT);
    pc.client.uploadFile = (_file: Blob, name: string, options?: UploadOptions) =>
        new Promise<UploadedFile>((resolve, reject) => {
            const settle = (run: () => void) => act(async () => run());
            uploads.push({
                name,
                signal: options!.signal!,
                progress: (sent, total) => options!.onUploadProgress!(sent, total),
                done: () => settle(() => resolve({ url: `/api/files/uploads/${name}` } as UploadedFile)),
                refuse: () => settle(() => reject(new GaiaApiError(400, 'no', undefined, undefined, { status: 'unsupported_type', extension: '.exe' }))),
            });
        });
    usePage.setState({ chat, shown: true });
    await mountChat(pc.client, <Page />);
    return pc;
}

const pick = (...names: string[]) => act(async () => mockPick(names.map((name) => ({ uri: `file:///cache/${name}`, name, size: name.length }))));
/** Only the message box's own chips: a sent message shows its file names too. */
const chips = () => screen.queryAllByLabelText(/^Remove [\w-]+\.(pdf|exe|png)/).map((n) => /^Remove (\S+)/.exec(String(n.props.accessibilityLabel))![1]);
const attached = () => Object.values(useAttachmentStore.getState().byBox).flat();
const draftOf = (chat: string) => useComposerQueueStore.getState().drafts[chat] ?? '';

(Platform.OS === 'web' ? describe.skip : describe)('leaving a chat with something unsent in it', () => {
    const revoke = jest.fn();
    beforeAll(() => {
        URL.createObjectURL = jest.fn(() => 'blob:pasted');
        URL.revokeObjectURL = revoke;
    });
    beforeEach(async () => {
        jest.useFakeTimers();
        revoke.mockClear();
        speech.current = new FakeSpeech();
        await AsyncStorage.clear();
        useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-a.local:4243', pcId: 'pc-a' });
    });
    afterEach(async () => {
        await quit();
        jest.useRealTimers();
    });

    it('shows its files only there, in the same order, and another chat sends none of them', async () => {
        const pc = await open();
        await pick('one.pdf', 'two.pdf');
        await pc.uploads[1]!.done();
        await pc.uploads[0]!.done();
        expect(chips()).toEqual(['one.pdf', 'two.pdf']);
        await go(OTHER);
        expect(chips()).toEqual([]);
        await type('Hello');
        expect(pc.client.sent).toEqual([{ sessionId: OTHER, message: 'Hello' }]);
        await go(CHAT);
        expect(chips()).toEqual(['one.pdf', 'two.pdf']);
        expect(pc.uploads).toHaveLength(2);
        await type('Read these');
        expect(pc.client.sent.at(-1)!.message).toMatch(/one\.pdf[\s\S]*two\.pdf/);
        expect(chips()).toEqual([]);
        expect(attached()).toEqual([]);
    });

    it('goes on uploading while another chat shows, and a refused file keeps its reason', async () => {
        const pc = await open();
        await pick('one.pdf', 'bad.exe');
        await go(OTHER);
        expect(pc.uploads.map((u) => u.signal.aborted)).toEqual([false, false]);
        await act(async () => pc.uploads[0]!.progress(1, 2));
        await go(CHAT);
        expect(screen.getByText(/50\D?%/)).toBeTruthy();
        await go(OTHER);
        await pc.uploads[0]!.done();
        await pc.uploads[1]!.refuse();
        await go(CHAT);
        expect(attached().map((a) => a.status)).toEqual(['uploaded', 'failed']);
        expect(screen.getByText(attached()[1]!.error!)).toBeTruthy();
        expect(pc.uploads).toHaveLength(2);
    });

    it('gives another PC none of it: the upload ends, and a file picked for the first PC goes nowhere', async () => {
        const pc = await open();
        await pick('one.pdf');
        const pickForA = mockPick;
        await act(async () => useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-b.local:4243', pcId: 'pc-b' }));
        expect(pc.uploads[0]!.signal.aborted).toBe(true);
        expect(chips()).toEqual([]);
        await act(async () => pickForA([{ uri: 'file:///cache/late.pdf', name: 'late.pdf', size: 1 }]));
        expect(pc.uploads).toHaveLength(1);
        await act(async () => useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-a.local:4243', pcId: 'pc-a' }));
        expect(chips()).toEqual([]);
        expect(attached()).toEqual([]);
    });

    it('an Undo offered on New chat for one PC is gone on the next', async () => {
        await open(null);
        await pick('one.pdf');
        await fireEvent.press(screen.getByLabelText(/^Remove one\.pdf/));
        expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
        await act(async () => useConnectionStore.getState().setConnection({ baseUrl: 'https://pc-b.local:4243', pcId: 'pc-b' }));
        await advance(0);
        expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    });

    it('drops the files of a deleted chat', async () => {
        const pc = await open();
        await pick('one.pdf');
        await go(OTHER);
        await act(async () => markChatGone(CHAT));
        expect(pc.uploads[0]!.signal.aborted).toBe(true);
        expect(attached()).toEqual([]);
    });

    it("lets go of a pasted file's address only when its chip goes", async () => {
        await open();
        await act(async () => mockPick([{ uri: 'blob:pasted', name: 'shot.png', size: 3, mimeType: 'image/png', blob: new Blob(['png']) }]));
        await go(OTHER);
        await go(CHAT);
        expect(chips()).toEqual(['shot.png']);
        expect(revoke).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByLabelText(/^Remove shot\.png/));
        expect(revoke.mock.calls).toEqual([['blob:pasted']]);
    });

    it('sends what is attached on New chat with the message that starts the chat, and leaves nothing behind', async () => {
        const pc = await open(null);
        await pick('one.pdf');
        await pc.uploads[0]!.done();
        await type('Read this');
        await advance(1000);
        expect(usePage.getState().chat).toBe(CHAT);
        expect(pc.client.sent).toHaveLength(1);
        expect(pc.client.sent[0]!.message).toMatch(/Read this[\s\S]*one\.pdf/);
        expect(attached()).toEqual([]);
    });

    describe('while dictating', () => {
        const dictate = async () => {
            await fireEvent.changeText(screen.getByTestId('composer-input'), 'Note:');
            await fireEvent.press(screen.getByLabelText(t('dictation.start')));
            await advance(0);
            await act(async () => speech.current.emitPartial('buy milk'));
        };

        it('keeps the words heard in its own box, stops the microphone, and sends nothing', async () => {
            const pc = await open();
            await dictate();
            await go(OTHER);
            expect(speech.current.cancels).toBe(1);
            expect(draftOf(OTHER)).toBe('');
            expect(screen.getByTestId('composer-input').props.value).toBe('');
            await advance(5000);
            await go(CHAT);
            expect(screen.getByTestId('composer-input').props.value).toBe('Note: buy milk');
            expect(pc.client.sent).toEqual([]);
        });

        it('does the same when another page covers the chat, which stays open behind it', async () => {
            const pc = await open();
            await dictate();
            await act(async () => usePage.setState({ shown: false }));
            expect(speech.current.cancels).toBe(1);
            await advance(5000);
            await act(async () => usePage.setState({ shown: true }));
            expect(screen.getByTestId('composer-input').props.value).toBe('Note: buy milk');
            expect(pc.client.sent).toEqual([]);
        });
    });
});
