// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaClient, RequestOptions, SetupCheck, SystemStatus } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { GaiaClientProvider } from '@/data';
import { useRouteChoiceStore } from '@/state/routeChoice';
import { ScreenBannerProvider, ThemeProvider, useScreenBanner } from '@/ui';

import { SetupGate } from './SetupGate';

jest.mock('@/features/banners/useBannerPick', () => ({ useBannerPick: () => ({ picked: null, refetch: jest.fn(), status: {} }) }));
jest.mock('@/features/pairing', () => ({ PinMismatchScreen: () => null, usePairAgain: () => ({ state: 'idle', run: jest.fn() }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('./SetupScreen', () => ({ SetupScreen: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const STARTING = 'Starting GAIA…';
const CANT_REACH = "Can't reach your PC";
const SLOW = 'GAIA is slow to answer.';

const refused = () => Promise.reject(new GaiaNetworkError('http://pc', new Error('refused')));
/** A request nothing answers: it ends when it is given up, or after `ms` as the setup check's own limit does. */
const silent = (options?: RequestOptions, ms?: number) =>
    new Promise<never>((_, reject) => {
        const fail = () => reject(new GaiaNetworkError('http://pc', new Error('no answer')));
        options?.signal?.addEventListener('abort', fail);
        if (ms !== undefined) setTimeout(fail, ms);
    });
const after = <T,>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

type Pc = 'silent' | 'refusing' | 'up' | { checkMs: number };

/** A PC whose state a test can change while the app runs. */
function fakePc(start: Pc) {
    const pc = { now: start, checks: 0 };
    const answers = <T,>(value: T, options?: RequestOptions): Promise<T> => (pc.now === 'silent' ? silent(options) : pc.now === 'refusing' ? refused() : Promise.resolve(value));
    const client = {
        health: (options?: RequestOptions) => answers({ status: 'ok' }, options),
        getSystemStatus: (options?: RequestOptions) => answers({ init_state: 'ready' } as unknown as SystemStatus, options),
        checkSetup: (_skip: boolean, options?: RequestOptions) => {
            pc.checks += 1;
            if (pc.now === 'silent') return silent(options, 20_000);
            if (pc.now === 'refusing') return refused();
            if (pc.now === 'up') return Promise.resolve({ ready: true } as SetupCheck);
            return pc.now.checkMs > 20_000 ? silent(options, 20_000) : after(pc.now.checkMs, { ready: true } as SetupCheck);
        },
    } as unknown as GaiaClient;
    return { pc, client };
}

/** Stands in for a `Screen` of the app. */
const Pane = () => (
    <View>
        <Text>App</Text>
        {useScreenBanner()}
    </View>
);

async function advance(ms: number) {
    for (let spent = 0; spent < ms; spent += 100) await act(async () => void (await jest.advanceTimersByTimeAsync(100)));
}

/** How long the startup screen stays, in ms, looked at every 100 ms. */
async function startupLasts(limit: number): Promise<number> {
    for (let spent = 0; spent <= limit; spent += 100) {
        if (!screen.queryByText(STARTING)) return spent;
        await advance(100);
    }
    throw new Error(`the startup screen was still up after ${limit} ms`);
}

async function launch(start: Pc) {
    const { pc, client } = fakePc(start);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <ScreenBannerProvider banner={<Text>Ambient banner</Text>}>
                            <SetupGate>
                                <Pane />
                            </SetupGate>
                        </ScreenBannerProvider>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return pc;
}

describeNative('launching with a paired PC', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        useRouteChoiceStore.setState({ choosing: false, last: null });
    });
    afterEach(async () => {
        await screen.unmount();
        jest.clearAllTimers();
        jest.useRealTimers();
    });

    it.each(['silent', 'refusing'] as const)('gives way to the app and its notice within about 5 s when the PC is %s', async (state) => {
        await launch(state);
        expect(screen.getByText(STARTING)).toBeTruthy();
        expect(await startupLasts(90_000)).toBeLessThanOrEqual(5_600);
        expect(screen.getByText('App')).toBeTruthy();
        expect(screen.getByText(CANT_REACH)).toBeTruthy();
    });

    it('never shows the banner on the startup screen', async () => {
        await launch({ checkMs: 3_000 });
        expect(screen.getByText(STARTING)).toBeTruthy();
        expect(screen.queryByText('Ambient banner')).toBeNull();
        await advance(4_000);
        expect(screen.getByText('Ambient banner')).toBeTruthy();
    });

    it('goes on at once when every address was tried and the PC refuses', async () => {
        useRouteChoiceStore.setState({ choosing: true, last: null });
        await launch('refusing');
        await advance(1_500);
        expect(screen.getByText(STARTING)).toBeTruthy();
        await act(async () => useRouteChoiceStore.setState({ choosing: false, last: 'unreachable' }));
        expect(screen.queryByText(STARTING)).toBeNull();
        expect(screen.getByText(CANT_REACH)).toBeTruthy();
    });

    it('waits for the address to be picked, so moving to another one never flashes the notice', async () => {
        useRouteChoiceStore.setState({ choosing: true, last: null });
        const pc = await launch('silent');
        await advance(7_000);
        expect(screen.getByText(STARTING)).toBeTruthy();
        await act(async () => useRouteChoiceStore.setState({ choosing: false, last: 'chosen' }));
        await advance(300);
        expect(screen.queryByText(CANT_REACH)).toBeNull();
        pc.now = 'up';
    });

    it('opens the app at once when the PC answers', async () => {
        await launch('up');
        expect(await startupLasts(5_000)).toBeLessThanOrEqual(100);
        expect(screen.getByText('App')).toBeTruthy();
    });

    it('keeps waiting for a PC that answers but is slow with its setup check, and never calls it unreachable', async () => {
        await launch({ checkMs: 15_000 });
        await advance(14_000);
        expect(screen.getByText(STARTING)).toBeTruthy();
        const more = await startupLasts(5_000);
        expect(14_000 + more).toBeLessThanOrEqual(15_200);
        expect(screen.getByText('App')).toBeTruthy();
        expect(screen.queryByText(CANT_REACH)).toBeNull();
    });

    it('says the PC is slow, not unreachable, when the check never answers, and goes on by itself later', async () => {
        const pc = await launch({ checkMs: 60_000 });
        expect(await startupLasts(90_000)).toBeLessThanOrEqual(22_000);
        expect(screen.getByText(SLOW)).toBeTruthy();
        expect(screen.queryByText(CANT_REACH)).toBeNull();
        pc.now = 'up';
        await advance(60_000);
        expect(screen.queryByText(SLOW)).toBeNull();
    });

    it('keeps the screen on "Try again", with only the button busy', async () => {
        await launch('silent');
        await startupLasts(90_000);
        await fireEvent.press(screen.getByText('Try again'));
        for (let i = 0; i < 5; i += 1) {
            expect(screen.queryByText(STARTING)).toBeNull();
            expect(screen.getByText('App')).toBeTruthy();
            expect(screen.getByRole('button', { name: 'Try again', busy: true })).toBeTruthy();
            await advance(1_000);
        }
        await advance(1_000);
        expect(screen.queryByRole('button', { name: 'Try again', busy: true })).toBeNull();
        expect(screen.getByText(CANT_REACH)).toBeTruthy();
    });

    it('shows a refused "Try again" as busy long enough to see', async () => {
        await launch('refusing');
        await startupLasts(90_000);
        await fireEvent.press(screen.getByText('Try again'));
        await advance(400);
        expect(screen.getByRole('button', { name: 'Try again', busy: true })).toBeTruthy();
        await advance(400);
        expect(screen.queryByRole('button', { name: 'Try again', busy: true })).toBeNull();
    });

    it('goes on by itself from the notice once the PC is back, though the status read still hangs', async () => {
        const pc = await launch('silent');
        await startupLasts(90_000);
        expect(screen.getByText(CANT_REACH)).toBeTruthy();
        pc.now = 'up';
        await advance(11_000);
        expect(screen.queryByText(CANT_REACH)).toBeNull();
        expect(screen.queryByText(STARTING)).toBeNull();
        expect(screen.getByText('App')).toBeTruthy();
    });
});
