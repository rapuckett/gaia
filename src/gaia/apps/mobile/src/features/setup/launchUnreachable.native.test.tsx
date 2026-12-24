// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Platform, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaClient, RequestOptions, SetupCheck, SystemStatus } from '@/api/client.types';
import { GaiaNetworkError, GaiaPinMismatchError } from '@/api/errors';
import { GaiaClientProvider } from '@/data';
import { usePcReachStore } from '@/state/pcReach';
import { useStartupHoldStore } from '@/state/startupHold';
import { useRouteChoiceStore } from '@/state/routeChoice';
import { ScreenBannerProvider, ThemeProvider, useScreenBanner } from '@/ui';

import { UnreachableHost } from '@/features/unreachable/UnreachableHost';
import { UnreachableSign } from '@/features/unreachable/UnreachableSign';

import { useGateReach } from './gateReach';
import { useGateRecheck } from './gateRecheck';
import { PcReachHost } from './PcReachHost';
import { SetupGate } from './SetupGate';
import { WhenSmooth } from './StartupCover';

jest.mock('@/features/banners/useBannerPick', () => ({ useBannerPick: () => ({ picked: null, refetch: jest.fn(), status: {} }) }));
jest.mock('@/features/pairing', () => ({ PinMismatchScreen: () => {
        const { Text: T } = jest.requireActual('react-native');
        return <T>Pair again</T>;
    }, usePairAgain: () => ({ state: 'idle', run: jest.fn() }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('./SetupScreen', () => ({
    SetupScreen: () => {
        const { Text: T } = jest.requireActual('react-native');
        return <T>Setup</T>;
    },
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const STARTING = 'Starting GAIA…';
const SLOW = 'GAIA is slow to answer.';
/** 2 s with the fade, less the second a slow phone may take to draw the app. */
const LIMIT = 1_400;
const HIDDEN = { includeHiddenElements: true };

const refused = () => Promise.reject(new GaiaNetworkError('http://pc', new Error('refused')));
/** A request nothing answers: it ends when it is given up, or after `ms` as the setup check's own limit does. */
const silent = (options?: RequestOptions, ms?: number) =>
    new Promise<never>((_, reject) => {
        const fail = () => reject(new GaiaNetworkError('http://pc', new Error('no answer')));
        options?.signal?.addEventListener('abort', fail);
        if (ms !== undefined) setTimeout(fail, ms);
    });
const after = <T,>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

type Pc = 'silent' | 'refusing' | 'up' | { checkMs: number; check?: Partial<SetupCheck>; error?: Error };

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
            return pc.now.checkMs > 20_000 ? silent(options, 20_000) : after(pc.now.checkMs, { ready: true, ...pc.now.check } as SetupCheck).then((c) => {
                      if (typeof pc.now === 'object' && pc.now.error) throw pc.now.error;
                      return c;
                  });
        },
    } as unknown as GaiaClient;
    return { pc, client };
}

/** Stands in for a `Screen` of the app. */
let mounts = 0;
/** What `useGateReach` told the app, in every render: a sender may only act on null. */
let reaches: (string | null)[] = [];
const Pane = () => {
    const recheck = useGateRecheck();
    const reach = useGateReach();
    useEffect(() => void reaches.push(reach));
    useEffect(() => {
        mounts += 1;
    }, []);
    return (
        <View>
            <UnreachableSign />
            <Text>App</Text>
            {recheck ? <Text onPress={() => void recheck()}>Recheck</Text> : null}
            {useScreenBanner()}
        </View>
    );
};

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
                                <PcReachHost />
                                <UnreachableHost />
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
        mounts = 0;
        reaches = [];
        useRouteChoiceStore.setState({ choosing: false, last: null });
        useStartupHoldStore.setState({ held: false, chat: false, up: true });
    });
    afterEach(async () => {
        await screen.unmount();
        jest.clearAllTimers();
        jest.useRealTimers();
    });

    it.each<[string, Pc]>([
        ['silent', 'silent'],
        ['refusing', 'refusing'],
        ['slow with its setup check', { checkMs: 15_000 }],
        ['never done with its setup check', { checkMs: 60_000 }],
    ])('opens the app within 2 s when the PC is %s', async (_, state) => {
        await launch(state);
        expect(screen.getByText(STARTING)).toBeTruthy();
        expect(await startupLasts(90_000)).toBeLessThanOrEqual(LIMIT);
        expect(screen.getByText('App')).toBeTruthy();
    });

    it('opens the app within 2 s while the address is still being picked', async () => {
        useRouteChoiceStore.setState({ choosing: true, last: null });
        await launch('silent');
        expect(await startupLasts(90_000)).toBeLessThanOrEqual(LIMIT);
        expect(screen.getByText('App')).toBeTruthy();
    });

    it('opens the app at once when the PC answers', async () => {
        await launch('up');
        expect(await startupLasts(5_000)).toBeLessThanOrEqual(500);
        expect(screen.getByText('App')).toBeTruthy();
    });

    /** What is mounted over time, in 8 ms steps: `app` counts while it is still covered too. */
    async function sequence(ms: number, app = 'App'): Promise<string[]> {
        const seen: string[] = [];
        for (let spent = 0; spent < ms; spent += 8) {
            const covered = !!screen.queryByText(app, HIDDEN) && !screen.queryByText(app);
            const now = [screen.queryByText(STARTING) && 'starting', covered && `${app} covered`, screen.queryByText(app) && app].filter(Boolean).join('+');
            if (seen.at(-1) !== now) seen.push(now);
            await act(async () => void (await jest.advanceTimersByTimeAsync(8)));
        }
        return seen;
    }

    it('mounts the app beneath the startup screen, out of reach, then fades to it', async () => {
        await launch('silent');
        expect(await sequence(1_600)).toEqual(['starting', 'starting+App covered', 'starting+App', 'App']);
        expect(useStartupHoldStore.getState().up).toBe(false);
        expect(mounts).toBe(1);
    });

    it('has the app mounted long before the limit, so drawing it does not add to the wait', async () => {
        await launch('silent');
        await advance(200);
        expect(useStartupHoldStore.getState().up).toBe(true);
        expect(screen.getByText('App', HIDDEN)).toBeTruthy();
        expect(screen.getByText(STARTING)).toBeTruthy();
        expect(screen.getByTestId('startup-cover').props.pointerEvents).toBe('auto');
    });

    it('never uncovers the app on a PC that needs setup', async () => {
        await launch({ checkMs: 300, check: { ready: false, stage: 'models' } as Partial<SetupCheck> });
        const seen = await sequence(1_600);
        expect(seen).not.toContain('App');
        expect(seen).not.toContain('starting+App');
        expect(screen.getByText('Setup')).toBeTruthy();
        expect(screen.queryByText('App', HIDDEN)).toBeNull();
    });

    it('tells the covered app the PC is unknown until the check is done, so nothing is sent from beneath', async () => {
        const pc = await launch({ checkMs: 500 });
        await advance(400);
        expect(screen.getByText('App', HIDDEN)).toBeTruthy();
        expect(new Set(reaches)).toEqual(new Set(['unknown']));
        await advance(1_500);
        expect(reaches.at(-1)).toBeNull();
        expect(pc.checks).toBe(1);
    });

    it.each<[string, Pc]>([
        ['needs setup', { checkMs: 500, check: { ready: false, stage: 'models' } as Partial<SetupCheck> }],
        ['has another certificate', { checkMs: 500, error: new GaiaPinMismatchError() }],
        ['never answers', 'silent'],
    ])('never tells the app it may act on a PC that %s', async (_, state) => {
        await launch(state);
        await advance(4_000);
        expect(reaches.length).toBeGreaterThan(0);
        expect(reaches).not.toContain(null);
    });

    it('waits for the first screen to be complete on a PC that answered, but not for long', async () => {
        useStartupHoldStore.setState({ held: true });
        await launch('up');
        await advance(700);
        expect(screen.getByText(STARTING)).toBeTruthy();
        await act(async () => useStartupHoldStore.setState({ held: false }));
        await advance(500);
        expect(screen.queryByText(STARTING)).toBeNull();
        await screen.unmount();
        useStartupHoldStore.setState({ held: true });
        await launch('up');
        expect(await startupLasts(5_000)).toBeLessThanOrEqual(1_700);
    });

    it('fades only once frames run again, and not later than its limit', async () => {
        let gap = 120;
        const real = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), gap)) as unknown as typeof requestAnimationFrame;
        try {
            const smooth = jest.fn();
            const view = await render(<WhenSmooth onSmooth={smooth} />);
            await advance(200);
            expect(smooth).not.toHaveBeenCalled();
            await advance(200);
            expect(smooth).toHaveBeenCalledTimes(1);
            await view.unmount();
            gap = 16;
            smooth.mockClear();
            await render(<WhenSmooth onSmooth={smooth} />);
            await advance(100);
            expect(smooth).toHaveBeenCalledTimes(1);
        } finally {
            globalThis.requestAnimationFrame = real;
        }
    });

    it('claims nothing about the PC until it knows, then shows the sign', async () => {
        await launch('silent');
        await startupLasts(90_000);
        expect(usePcReachStore.getState().reach).toBe('unknown');
        expect(screen.queryByTestId('unreachable-sign')).toBeNull();
        await advance(5_000);
        expect(usePcReachStore.getState().reach).toBe('unreachable');
        expect(screen.getByTestId('unreachable-sign')).toBeTruthy();
        expect(mounts).toBe(1);
    });

    it('changes nothing on screen when the PC answers after 3 s', async () => {
        await launch({ checkMs: 3_000 });
        const said = new Set<string>();
        for (let i = 0; i < 100; i += 1) {
            await advance(100);
            expect(screen.queryByTestId('unreachable-sign')).toBeNull();
            said.add(usePcReachStore.getState().reach);
        }
        expect([...said]).not.toContain('unreachable');
        expect(usePcReachStore.getState().reach).toBe('answered');
        expect(mounts).toBe(1);
    });

    it('never flashes the sign while the address is being picked', async () => {
        useRouteChoiceStore.setState({ choosing: true, last: null });
        await launch('silent');
        await advance(7_000);
        expect(screen.queryByTestId('unreachable-sign')).toBeNull();
        await act(async () => useRouteChoiceStore.setState({ choosing: false, last: 'chosen' }));
        await advance(2_000);
        expect(screen.queryByTestId('unreachable-sign')).toBeNull();
    });

    it.each<[string, Pc, string]>([
        ['setup that is needed', { checkMs: 4_000, check: { ready: false, stage: 'models' } as Partial<SetupCheck> }, 'Setup'],
        ['a changed certificate', { checkMs: 4_000, error: new GaiaPinMismatchError() }, 'Pair again'],
    ])('puts %s in place of the app when the check finds it later', async (_, state, shown) => {
        await launch(state);
        await advance(3_000);
        expect(screen.getByText('App')).toBeTruthy();
        await advance(1_500);
        expect(screen.getByText(shown)).toBeTruthy();
        expect(screen.queryByText('App')).toBeNull();
    });

    it('never shows the banner on the startup screen', async () => {
        await launch('silent');
        expect(screen.getByText(STARTING)).toBeTruthy();
        expect(screen.queryByText('Ambient banner')).toBeNull();
        await startupLasts(90_000);
        expect(screen.getByText('Ambient banner')).toBeTruthy();
    });

    it('says the PC is slow, not unreachable, when the check never answers, and goes on by itself later', async () => {
        const pc = await launch({ checkMs: 60_000 });
        await advance(22_000);
        expect(screen.getByText(SLOW)).toBeTruthy();
        expect(screen.queryByTestId('unreachable-sign')).toBeNull();
        pc.now = 'up';
        await advance(60_000);
        expect(screen.queryByText(SLOW)).toBeNull();
    });

    it('keeps the app and the sign on screen while the sheet checks again', async () => {
        await launch('silent');
        await advance(6_000);
        await fireEvent.press(screen.getByText('Recheck'));
        for (let i = 0; i < 7; i += 1) {
            expect(screen.queryByText(STARTING)).toBeNull();
            expect(screen.getByText('App')).toBeTruthy();
            expect(screen.getByTestId('unreachable-sign')).toBeTruthy();
            await advance(1_000);
        }
        expect(mounts).toBe(1);
    });

    it('goes on by itself once the PC is back, though the status read still hangs', async () => {
        const pc = await launch('silent');
        await advance(6_000);
        expect(screen.getByTestId('unreachable-sign')).toBeTruthy();
        pc.now = 'up';
        await advance(11_000);
        expect(screen.queryByTestId('unreachable-sign')).toBeNull();
        expect(usePcReachStore.getState().reach).toBe('answered');
        expect(mounts).toBe(1);
    });
});
