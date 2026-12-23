// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, renderHook, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import { GaiaApiError } from '@/api/errors';
import type { FakeGaiaClient } from '@/api/fake';
import { GaiaClientProvider, resendTurn, useDeleteSession } from '@/data';
import { queueUnsent } from '@/features/composer/composerQueue';
import { forgetPc } from '@/features/pairing/pairedPcs';
import { setPairingService } from '@/features/pairing/registry';
import type { PairingService } from '@/features/pairing/service';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { advance, CHAT, fakePc, mountChat, quit, TEXT, type } from '@/test-support/unsentChat';

import { ChatScreen } from './ChatScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('./header', () => ({ ChatHeader: () => null }));

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const NEXT_STATUS_MS = 31_000;

const sendAgain = () => screen.queryByLabelText(t('queue.sendAgainAria', { text: TEXT }));
const use = (pcId: string) => useConnectionStore.getState().setConnection({ baseUrl: `https://${pcId}.local:4243`, pcId });
const open = (client: FakeGaiaClient) => mountChat(client, <ChatScreen sessionId={CHAT} />);
/** Everything this phone has written, to look for the text in. */
const onPhone = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));

describeNative('an unsent message after quitting the app', () => {
    beforeEach(async () => {
        jest.useFakeTimers();
        await AsyncStorage.clear();
        use('pc-a');
    });
    afterEach(async () => {
        await quit();
        setPairingService(null);
        jest.useRealTimers();
    });

    async function undecidedThenQuit() {
        const pc = fakePc();
        await open(pc.client);
        pc.up = false;
        await type(TEXT);
        await quit();
        return pc;
    }

    it('is still shown as undecided while the PC is off, then as Not sent, and never goes out by itself', async () => {
        const pc = await undecidedThenQuit();
        await open(pc.client);
        await advance(NEXT_STATUS_MS);
        expect(screen.getAllByText(TEXT)).toHaveLength(1);
        expect(screen.getByTestId('send-undecided')).toBeTruthy();
        expect(sendAgain()).toBeNull();
        pc.up = true;
        await advance(NEXT_STATUS_MS);
        expect(screen.getByText('The costs.')).toBeTruthy();
        expect(sendAgain()).toBeTruthy();
        expect(screen.getAllByText(TEXT)).toHaveLength(1);
        await advance(60_000);
        expect(pc.client.sent).toHaveLength(1);
        await fireEvent.press(sendAgain()!);
        await advance(10_000);
        expect(pc.client.sent).toHaveLength(2);
        expect(await onPhone()).not.toContain(TEXT);
    });

    it('is not offered again when the PC got it', async () => {
        const pc = fakePc();
        await open(pc.client);
        pc.up = false;
        pc.takesSilently = true;
        await type(TEXT);
        await quit();
        expect(await onPhone()).toContain(TEXT);
        pc.up = true;
        await open(pc.client);
        await advance(NEXT_STATUS_MS);
        expect(screen.getAllByText(TEXT)).toHaveLength(1);
        expect(sendAgain()).toBeNull();
        expect(pc.client.sent).toHaveLength(1);
        expect(await onPhone()).not.toContain(TEXT);
    });

    it('keeps a refused message, until it is removed', async () => {
        const pc = fakePc();
        await open(pc.client);
        pc.refuseWith = new GaiaApiError(403, 'Not allowed from a phone.');
        await type(TEXT);
        await quit();
        await open(pc.client);
        expect(sendAgain()).toBeTruthy();
        expect(screen.getByText('Not allowed from a phone.')).toBeTruthy();
        await fireEvent.press(screen.getByLabelText(t('queue.removeAria', { text: TEXT })));
        await advance(10);
        expect(await onPhone()).not.toContain(TEXT);
    });

    it('keeps a message that was waiting in line, without sending it by itself', async () => {
        const pc = fakePc();
        pc.client.sendMessage = async function* () {
            yield { type: 'chunk', content: 'Working' };
            await new Promise(() => undefined);
        };
        await open(pc.client);
        await type('A long job');
        await type(TEXT);
        await quit();
        const sent: string[] = [];
        pc.client.sendMessage = async function* (_chat, text) {
            sent.push(text);
            yield { type: 'done' };
        };
        await open(pc.client);
        await advance(NEXT_STATUS_MS);
        expect(sendAgain()).toBeTruthy();
        expect(sent).toEqual([]);
    });

    it("stays with its own PC: another PC's chat never shows it, and it is there on the way back", async () => {
        const pc = fakePc();
        await open(pc.client);
        pc.up = false;
        await type(TEXT);
        await act(async () => use('pc-b'));
        await advance(10);
        expect(screen.queryByText(TEXT)).toBeNull();
        await quit();
        const other = fakePc();
        await open(other.client);
        await advance(NEXT_STATUS_MS);
        expect(screen.queryByText(TEXT)).toBeNull();
        expect(sendAgain()).toBeNull();
        await quit();
        use('pc-a');
        await open(pc.client);
        await advance(NEXT_STATUS_MS);
        expect(screen.getAllByText(TEXT)).toHaveLength(1);
        expect(screen.getByTestId('send-undecided')).toBeTruthy();
    });

    it.each(['a queued message', 'a question asked again'])('brings back %s that the switch itself cut off, once', async (kind) => {
        const pc = fakePc();
        const { queryClient } = await open(pc.client);
        const sent: string[] = [];
        let endReply!: () => void;
        const replyEnds = new Promise<void>((resolve) => (endReply = resolve));
        pc.client.sendMessage = async function* (_chat, text) {
            sent.push(text);
            if (text === TEXT) await new Promise(() => undefined);
            yield { type: 'chunk', content: 'Working' };
            await replyEnds;
            yield { type: 'done' };
        };
        if (kind === 'a queued message') {
            await type('A long job');
            await type(TEXT);
            endReply();
            await advance(10_000);
        } else {
            await act(async () => void resendTurn({ client: pc.client, queryClient }, CHAT, TEXT, (text, error) => queueUnsent(CHAT, text, error)));
            await advance(10);
        }
        expect(sent.filter((text) => text === TEXT)).toHaveLength(1);

        await act(async () => use('pc-b'));
        await advance(NEXT_STATUS_MS);
        expect(screen.queryByText(TEXT)).toBeNull();
        await act(async () => use('pc-a'));
        await advance(NEXT_STATUS_MS);
        expect(screen.getAllByText(TEXT)).toHaveLength(1);
        expect(sendAgain()).toBeTruthy();
        expect(sent.filter((text) => text === TEXT)).toHaveLength(1);
    });

    it('comes back with a word of caution when the chat had never loaded and already has the same text', async () => {
        const pc = fakePc();
        pc.saved.push({ ...pc.saved[0]!, id: 3, content: TEXT }, { ...pc.saved[1]!, id: 4, content: 'The rent.' });
        pc.up = false;
        await open(pc.client);
        await type(TEXT);
        await quit();
        pc.up = true;
        await open(pc.client);
        await advance(NEXT_STATUS_MS);
        expect(sendAgain()).toBeTruthy();
        expect(screen.getByText(/already has a message with this text/)).toBeTruthy();
    });

    it('goes when its chat is deleted', async () => {
        const pc = await undecidedThenQuit();
        pc.up = true;
        const { queryClient } = await open(pc.client);
        await advance(10);
        expect(await onPhone()).toContain(TEXT);
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={pc.client}>{children}</GaiaClientProvider>
            </QueryClientProvider>
        );
        const { result } = await renderHook(() => useDeleteSession(), { wrapper });
        await act(async () => void (await result.current.mutateAsync(CHAT)));
        await advance(10);
        expect(await onPhone()).not.toContain(TEXT);
    });

    it('goes when its PC is removed from the phone', async () => {
        setPairingService({ forget: jest.fn(async () => {}) } as unknown as PairingService);
        await undecidedThenQuit();
        expect(await onPhone()).toContain(TEXT);
        await act(() => forgetPc('pc-a'));
        expect(await onPhone()).not.toContain(TEXT);
    });

    it('never writes the text to the log', async () => {
        const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => jest.spyOn(console, level).mockImplementation(() => undefined));
        const pc = await undecidedThenQuit();
        const [key] = (await AsyncStorage.getAllKeys()).filter((k) => k.includes('unsent'));
        await AsyncStorage.setItem(key!, `{"${TEXT}`);
        await open(pc.client);
        const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls.map((c) => c.map(String))));
        spies.forEach((s) => s.mockRestore());
        expect(logged).not.toContain('second file');
    });
});
