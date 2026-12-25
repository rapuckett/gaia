// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Platform, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { useGaiaClient } from '@/data/GaiaClientProvider';
import { createFakePairingService } from '@/features/pairing/fakePairingService';
import { PairingGate } from '@/features/pairing/PairingGate';
import { setPairingService } from '@/features/pairing/registry';
import type { PairedPc, PairingStatus } from '@/features/pairing/service';
import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { endDemo, useDemoStore } from '@/state/demo';
import { UIProvider } from '@/ui';

import { AppSession } from './AppSession';
import { CLEARING } from './appState';
import { PairingRoute } from './PairingRoute';
import { startDemo } from './TryDemo';

const mockRouter = { replace: jest.fn(), back: jest.fn(), canGoBack: () => true };
const mockReplace = mockRouter.replace;
jest.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({}), useRouter: () => mockRouter }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const PC = { baseUrl: 'https://192.168.1.20:4243', pcId: 'a1'.repeat(16), pinned: true as const };
const PAIRED: PairedPc = { id: PC.pcId, name: 'Office PC', connection: PC };

let shown: { client: unknown; queries: QueryClient } | null = null;

function App() {
    const client = useGaiaClient();
    const queries = useQueryClient();
    useEffect(() => {
        shown = { client, queries };
    });
    const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => client!.listSessions(), enabled: client !== null });
    return <Text>{`app with ${sessions.data?.total ?? '?'} chats`}</Text>;
}

const tick = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

async function mount(queries = new QueryClient(), route = false) {
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <AppSession client={null} queries={queries}>
                <UIProvider>
                    <PairingGate>{route ? <PairingRoute><Text>pairing route</Text></PairingRoute> : <App />}</PairingGate>
                </UIProvider>
            </AppSession>
        </SafeAreaProvider>,
    );
    await tick();
    return queries;
}

async function enter() {
    await fireEvent.press(await screen.findByTestId('try-demo'));
    await tick();
    await tick();
}

describeNative('the demo, in and out', () => {
    const network = jest.fn(() => Promise.reject(new Error('the demo asked the network')));
    const realFetch = global.fetch;

    beforeEach(() => {
        shown = null;
        mockReplace.mockClear();
        mockRouter.back.mockClear();
        network.mockClear();
        global.fetch = network as never;
        setPairingService(createFakePairingService());
        useDemoStore.setState({ phase: 'off', pairNext: false, failed: false });
        useConnectionStore.setState({ connection: null, restored: true, removedFrom: null, forgottenPc: null });
    });
    afterEach(async () => {
        await act(async () => endDemo(false));
        await tick();
        global.fetch = realFetch;
        setPairingService(null);
        useConnectionStore.setState({ connection: null });
    });

    it('opens from the welcome on a client and a cache of its own, and asks no network', async () => {
        const queries = await mount();
        queries.setQueryData(['sessions'], { sessions: [], total: 99 });
        expect(screen.getByText(t('mobileApp.demo.tryHint'))).toBeTruthy();
        await enter();

        expect(screen.getByText('app with 8 chats')).toBeTruthy();
        expect(useConnectionStore.getState().connection).toBeNull();
        expect(shown!.queries).not.toBe(queries);
        expect(queries.getQueryCache().getAll()).toEqual([]);
        expect(network).not.toHaveBeenCalled();
    });

    it('is offered on how to pair too', async () => {
        await mount();
        await fireEvent.press(screen.getByTestId('pairing-start'));
        await tick();
        expect(screen.getByTestId('try-demo')).toBeTruthy();
    });

    it('leaves to the welcome, or to how to pair when the person chose to pair, with its cache gone', async () => {
        const queries = await mount();
        await enter();
        const demoQueries = shown!.queries;
        await act(async () => endDemo(false));
        await tick();
        expect(screen.getByTestId('pairing-start')).toBeTruthy();
        expect(demoQueries.getQueryCache().getAll()).toEqual([]);
        expect(queries.getQueryCache().getAll()).toEqual([]);

        await enter();
        await act(async () => endDemo(true));
        await tick();
        expect(screen.getByTestId('pairing-paste')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('pairing-up'));
        expect(screen.getByTestId('pairing-start')).toBeTruthy();
    });

    it('is not offered, and does not start, while a PC is paired but none is in use', async () => {
        setPairingService(createFakePairingService({ paired: [PAIRED] }));
        await mount();
        expect(screen.getByTestId('pairing-saved-pcs')).toBeTruthy();
        expect(screen.queryByTestId('try-demo')).toBeNull();
        await expect(startDemo()).rejects.toMatchObject({ messageKey: 'mobileApp.demo.notWhilePaired' });
        expect(useDemoStore.getState().phase).toBe('off');
    });

    it('is offered and starts while the only PC left is being forgotten', async () => {
        setPairingService(createFakePairingService({ paired: [PAIRED] }));
        useConnectionStore.setState({ forgottenPc: { id: PAIRED.id, name: PAIRED.name } });
        await mount();
        await enter();
        expect(useDemoStore.getState().phase).toBe('on');
    });

    it.each(['entering', 'leaving'] as const)('never stays blank when clearing fails while %s', async (when) => {
        const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const real = CLEARING.turns!;
        const stuck = () => {
            throw new Error('stuck');
        };
        await mount();
        try {
            if (when === 'entering') CLEARING.turns = stuck;
            await enter();
            if (when === 'leaving') {
                CLEARING.turns = stuck;
                await act(async () => endDemo(false));
                await tick();
            }
            expect(useDemoStore.getState().phase).toBe('off');
            await screen.findByTestId('try-demo');
            const said = screen.queryByText(t('mobileApp.demo.startFailed'));
            if (when === 'entering') expect(said).toBeTruthy();
            else expect(said).toBeNull();
        } finally {
            CLEARING.turns = real;
            quiet.mockRestore();
        }
    });

    it('does not start with a PC connected or the saved one still being read', async () => {
        useConnectionStore.setState({ connection: PC });
        await expect(startDemo()).rejects.toMatchObject({ messageKey: 'mobileApp.demo.notWhilePaired' });
        useConnectionStore.setState({ connection: null, restored: false });
        await expect(startDemo()).rejects.toMatchObject({ messageKey: 'mobileApp.demo.notWhilePaired' });
        expect(useDemoStore.getState().phase).toBe('off');
    });

    it('ends if a PC is connected while it runs', async () => {
        await mount();
        await enter();
        await act(async () => useConnectionStore.getState().setConnection(PC));
        await tick();
        await tick();
        // Off the demo's chat, so the PC's app doesn't open on it or save it as the last one.
        expect(mockReplace).toHaveBeenCalledWith('/');
        expect(useDemoStore.getState().phase).toBe('off');
    });

    it('asks before a pairing route ends it, and stays in it with the link dropped', async () => {
        await mount(undefined, true);
        await enter();
        await tick();
        expect(screen.getByText(t('mobileApp.demo.leaveTitle'))).toBeTruthy();
        expect(screen.queryByText('pairing route')).toBeNull();
        await fireEvent.press(screen.getByTestId('demo-stay'));
        await tick();
        expect(mockRouter.back).toHaveBeenCalledTimes(1);
        expect(mockReplace).not.toHaveBeenCalled();
        expect(useDemoStore.getState().phase).toBe('on');
    });

    it('is left by a pairing route once the person says so', async () => {
        await mount(undefined, true);
        await enter();
        await tick();
        await fireEvent.press(screen.getByTestId('demo-leave-yes'));
        await tick();
        await tick();
        expect(mockReplace).toHaveBeenCalledWith('/');
        expect(mockRouter.back).not.toHaveBeenCalled();
        expect(screen.getByTestId('pairing-paste')).toBeTruthy();
    });

    it('cancels a pairing that was waiting, and one the PC allowed anyway changes nothing in it', async () => {
        const paired: PairedPc[] = [];
        let answer: (status: PairingStatus) => void = () => undefined;
        const cancel = jest.fn(async () => undefined);
        setPairingService({ ...createFakePairingService(), list: async () => paired, cancel, status: () => new Promise((resolve) => (answer = resolve)) });
        await mount();
        await fireEvent.press(screen.getByTestId('pairing-start'));
        await enter();
        expect(cancel).toHaveBeenCalledTimes(1);
        paired.push(PAIRED);
        await act(async () => answer({ state: 'paired', pc: PAIRED }));
        await tick();
        expect(useConnectionStore.getState().connection).toBeNull();
        expect(useDemoStore.getState().phase).toBe('on');
        expect(screen.getByText('app with 8 chats')).toBeTruthy();
    });

    it('gives a paired phone its PC client as before', async () => {
        const client = createFakeClient();
        useConnectionStore.setState({ connection: PC });
        await render(
            <AppSession client={client} queries={new QueryClient()}>
                <App />
            </AppSession>,
        );
        expect(shown!.client).toBe(client);
    });
});
