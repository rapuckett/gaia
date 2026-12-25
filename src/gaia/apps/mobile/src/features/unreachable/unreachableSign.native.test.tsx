// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import type { SystemStatus } from '@/api/client.types';
import { GaiaClientProvider } from '@/data';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { ConnectionOverride } from '@/features/pairing/routes';
import { setPairingService } from '@/features/pairing/registry';
import { SettingsHeader } from '@/features/settings/SettingsHeader';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { markPcReached, resetLastReachedThrottle } from '@/state/pcLastReached';
import { useLocaleStore } from '@/state/locale';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { fakeOfflineEngine, downloadState, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { useOfflineStore } from '@/features/offline';
import { textOf, walk } from '@/test-support/a11y';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { UnreachableHost } from './UnreachableHost';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: mockPush }), useNavigation: () => ({ openDrawer: jest.fn() }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const HOME = { kind: 'home', origin: 'https://192.168.1.20:4243' } as const;
const TAILNET = { kind: 'tailnet', origin: 'https://100.101.102.103:4243' } as const;
const healthy = { lemonade_running: true, context_size_sufficient: true, model_context_size: 65536, model_loaded: 'M', init_state: 'ready', download_progress: null } as unknown as SystemStatus;
const OFFLINE_INITIAL = useOfflineStore.getState();

type Pc = { now: 'up' | 'refusing' | 'silent' };
const advance = async (ms: number) => {
    for (let spent = 0; spent < ms; spent += 100) await act(async () => void (await jest.advanceTimersByTimeAsync(100)));
};
const sign = () => screen.queryByTestId('unreachable-sign');
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, '').replace(/\u00A0/g, ' ');

async function mount(now: Pc['now'], { tailnet = false } = {}) {
    const pc: Pc = { now };
    const client = createFakeClient({ status: healthy });
    const answer = <T,>(value: T): Promise<T> =>
        pc.now === 'silent' ? new Promise(() => undefined) : pc.now === 'refusing' ? Promise.reject(new GaiaNetworkError(HOME.origin, new Error('refused'))) : Promise.resolve(value);
    client.health = () => answer({ status: 'ok' } as never);
    client.getSystemStatus = () => answer(healthy);
    const routes = tailnet ? [HOME, TAILNET] : [HOME];
    const connection = { baseUrl: HOME.origin, pcId: 'pc', pinned: true as const, origins: routes.map((r) => r.origin), routes };
    setPairingService({ list: async () => [{ id: 'pc', name: 'Studio PC', connection }] } as never);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>
                            <ConnectionOverride.Provider value={connection}>
                                <PcReachHost />
                                <UnreachableHost />
                                <ScreenHeader title="Chat" />
                            </ConnectionOverride.Provider>
                        </SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await advance(300);
    return pc;
}

describeNative('the warning sign', () => {
    let said: jest.SpyInstance;
    const spoken = () => said.mock.calls.map(([text]) => plain(String(text)));

    beforeEach(() => {
        jest.useFakeTimers();
        mockNative = null;
        mockPush.mockClear();
        resetLastReachedThrottle();
        said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    });
    afterEach(() => {
        said.mockRestore();
        jest.useRealTimers();
        useOfflineStore.setState(OFFLINE_INITIAL, true);
    });

    it('is not there while the PC answers', async () => {
        await mount('up');
        expect(sign()).toBeNull();
        expect(spoken()).toEqual([]);
    });

    it('names the PC, and is said once however long the PC stays away', async () => {
        await mount('refusing');
        expect(plain(sign()!.props.accessibilityLabel as string)).toBe("Can't reach Studio PC. Shows details.");
        await advance(20_000);
        expect(spoken().filter((s) => s.startsWith("Can't reach"))).toHaveLength(1);
    });

    it('stays 3 s once shown, though "Connected" is said as soon as the PC is back', async () => {
        const pc = await mount('refusing');
        pc.now = 'up';
        await fireEvent.press(sign()!);
        await fireEvent.press(screen.getByTestId('unreachable-check'));
        await advance(1_000);
        expect(spoken().at(-1)).toBe('Connected to Studio PC.');
        expect(useUnreachableSignStore.getState()).toEqual({ shown: true, open: false });
        await advance(3_000);
        expect(sign()).toBeNull();
    });

    it('opens details with the general reason, and none about Tailscale on a PC without it', async () => {
        markPcReached('pc', Date.now() - 5 * 60_000);
        await mount('refusing');
        await fireEvent.press(sign()!);
        await advance(500);
        expect(screen.getByText('Your PC may be off, asleep or on another network. GAIA keeps trying.')).toBeTruthy();
        expect(plain(String(screen.getByTestId('unreachable-last').props.children))).toBe('Last connected 5 minutes ago');
        expect(screen.queryByTestId('unreachable-offline')).toBeNull();
        await fireEvent.press(screen.getByTestId('unreachable-close'));
        expect(useUnreachableSignStore.getState()).toEqual({ shown: true, open: false });
    });

    it('says how many messages will go out, counting none that wait for the person, until none is left', async () => {
        const line = () => screen.queryByTestId('unreachable-waiting');
        const waiting = (...states: ('queued' | 'failed')[]) => act(async () => useComposerQueueStore.setState({ byChat: { '': states.slice(0, 1).map(row), 'chat-1': states.slice(1).map(row) } }));
        const row = (state: 'queued' | 'failed', id: number) => ({ id, text: 'Hi', state });
        await mount('refusing');
        await fireEvent.press(sign()!);
        await advance(500);
        expect(line()).toBeNull();
        await waiting('queued', 'queued', 'failed');
        expect(line()).toHaveTextContent('2 messages will send when your PC is back.');
        await waiting('queued', 'failed');
        expect(line()).toHaveTextContent('1 message will send when your PC is back.');
        await waiting('failed');
        expect(line()).toBeNull();
        await act(async () => useComposerQueueStore.setState({ byChat: {} }));
    });

    it('mentions Tailscale when the PC has such an address', async () => {
        await mount('refusing', { tailnet: true });
        await fireEvent.press(sign()!);
        await advance(500);
        expect(screen.getByText(/Tailscale may be off on this phone or the PC/)).toBeTruthy();
    });

    it.each(['refusing', 'silent'] as const)('checks again, busy for 0.6 to about 5 s, then says it still can\'t when the PC is %s', async (how) => {
        const pc = await mount('refusing');
        pc.now = how;
        await fireEvent.press(sign()!);
        await fireEvent.press(screen.getByTestId('unreachable-check'));
        await advance(400);
        expect(screen.getByText('Checking…')).toBeTruthy();
        expect(screen.queryByText("Still can't reach it.")).toBeNull();
        await advance(how === 'silent' ? 5_400 : 600);
        expect(screen.getByText("Still can't reach it.")).toBeTruthy();
        expect(screen.getByText('Check again')).toBeTruthy();
    });

    it('points at the PC\'s two phone switches, by their names, only once a check has failed', async () => {
        await mount('refusing');
        await fireEvent.press(sign()!);
        expect(screen.queryByTestId('unreachable-switch-hint')).toBeNull();
        await fireEvent.press(screen.getByTestId('unreachable-check'));
        await advance(1_000);
        expect(plain(textOf(walk().find((n) => n.props.testID === 'unreachable-switch-hint')!))).toBe(
            "On your PC, open GAIA's Settings, then Connectors, then Phones and tablets, and check that “Use the GAIA app on phones and tablets” and “Allow paired devices to connect” are both on.",
        );
    });

    it('keeps the answer to Check again beside the button, never down in the scrolled text', async () => {
        await mount('refusing');
        await fireEvent.press(sign()!);
        await fireEvent.press(screen.getByTestId('unreachable-check'));
        await advance(1_000);
        expect(within(screen.getByTestId('unreachable-details')).queryByText("Still can't reach it.")).toBeNull();
        expect(screen.getByText("Still can't reach it.")).toBeTruthy();
    });

    it('says the last connection time once in Arabic, and once in its English gloss', async () => {
        useLocaleStore.setState({ locale: 'ar' });
        try {
            markPcReached('pc', Date.now() - 5 * 60_000);
            await mount('refusing');
            await fireEvent.press(sign()!);
            await advance(500);
            const line = plain(textOf(walk().find((n) => n.props.testID === 'unreachable-last')!));
            expect(line.match(/ago/g)).toHaveLength(1);
            expect(line).toContain('Last connected');
        } finally {
            useLocaleStore.setState({ locale: null });
        }
    });

    it('holds the sign\'s place until it has faded, so a title never widens underneath it', async () => {
        const pc = await mount('refusing');
        await advance(5_000);
        pc.now = 'up';
        await act(async () => useUnreachableSignStore.setState({ shown: false }));
        expect(sign()).toBeNull();
        expect(screen.getByTestId('unreachable-slot')).toBeTruthy();
        await advance(1_000);
        expect(screen.queryByTestId('unreachable-slot')).toBeNull();
    });

    it.each([
        ['Set up offline chat', downloadState('none')],
        ['Open offline chat', downloadState('ready')],
    ])('offers "%s" in a build with on-device models', async (label, download) => {
        mockNative = fakeOfflineEngine(READY_FOLDER, { download, smallDownload: downloadState('none', {}, 'small') }).native;
        useOfflineStore.setState({ ...OFFLINE_INITIAL, hydrated: true }, true);
        useOfflineStore.getState().followDownloads();
        await mount('refusing');
        await fireEvent.press(sign()!);
        await advance(500);
        expect(mockPush).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByText(label));
        expect(mockPush).toHaveBeenCalledWith('/offline');
    });

    it('sits in the Settings header too, before its own buttons', async () => {
        await render(
            <QueryClientProvider client={new QueryClient()}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SettingsHeader title="Settings" />
                    </ThemeProvider>
                </SafeAreaProvider>
            </QueryClientProvider>,
        );
        expect(sign()).toBeNull();
        await act(async () => useUnreachableSignStore.setState({ shown: true }));
        expect(sign()).toBeTruthy();
        await act(async () => useUnreachableSignStore.setState({ shown: false }));
    });
});
