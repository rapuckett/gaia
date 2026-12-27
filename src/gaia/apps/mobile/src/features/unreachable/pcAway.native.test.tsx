// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaClient } from '@/api/client.types';
import { LIST_LOAD_TIMEOUT_MS } from '@/api/constants';
import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ConnectorsScreen } from '@/features/connectors';
import { DocumentsScreen } from '@/features/documents';
import { MemoryScreen } from '@/features/memory';
import { SchedulesScreen } from '@/features/schedules';
import { SECTION_ORDER, SETTINGS_SECTIONS } from '@/features/settings/sections';
import { SkillsScreen } from '@/features/skills';
import { UsageScreen } from '@/features/usage';
import { usePcReachStore } from '@/state/pcReach';
import { placeholdersOnScreen } from '@/test-support/loadStates';
import { walk } from '@/test-support/a11y';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

jest.mock('expo-router', () => ({
    router: { push: jest.fn(), replace: jest.fn() },
    useIsFocused: () => true,
    useFocusEffect: () => undefined,
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
    useNavigation: () => ({ openDrawer: jest.fn(), addListener: () => () => undefined }),
    useLocalSearchParams: () => ({}),
    usePathname: () => '/',
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const ADDRESS = 'http://192.168.1.20:4200';

const refused = () => Promise.reject(new GaiaNetworkError(`${ADDRESS}/api/x`, new Error('Network request failed')));
const silent = () => new Promise<never>(() => undefined);
const failing = () => Promise.reject(new GaiaApiError(500, 'the PC failed'));

function clientOf(answer: () => Promise<unknown>): GaiaClient {
    return new Proxy(createFakeClient({}), {
        get(target, key, receiver) {
            const value = Reflect.get(target, key, receiver);
            return typeof value === 'function' ? answer : value;
        },
    });
}

async function mount(node: ReactElement, answer: () => Promise<unknown>, client: GaiaClient = clientOf(answer)) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{node}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    await act(async () => void (await jest.advanceTimersByTimeAsync(LIST_LOAD_TIMEOUT_MS + 1000)));
    return queryClient;
}

/** What a red or amber notice and an error screen are to a screen reader. */
const alarms = () => walk(screen.toJSON()).filter((n) => n.props.accessibilityRole === 'alert' || n.props.role === 'alert' || n.props.accessibilityLiveRegion === 'assertive');

const PC_SCREENS: [string, () => ReactElement][] = [
    ...SECTION_ORDER.filter((id) => !SETTINGS_SECTIONS[id].local).map((id): [string, () => ReactElement] => {
        const Pane = SETTINGS_SECTIONS[id].pane;
        return [`Settings ${id}`, () => <Pane />];
    }),
    ['Documents', () => <DocumentsScreen />],
    ['Skills', () => <SkillsScreen onTry={jest.fn()} />],
    ['Schedules', () => <SchedulesScreen onOpenUnreadImages={jest.fn()} onOpenChat={jest.fn()} onOpenAutomations={jest.fn()} />],
    ['Memory', () => <MemoryScreen onOpenUnreadImages={jest.fn()} onBack={jest.fn()} />],
    ['Connectors', () => <ConnectorsScreen />],
    ['Usage', () => <UsageScreen onBack={jest.fn()} />],
];

describeNative('with the PC away', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        usePcReachStore.setState({ reach: 'unreachable', catchingUp: false });
    });
    afterEach(() => {
        usePcReachStore.setState({ reach: 'answered', catchingUp: false });
        jest.useRealTimers();
    });

    describe.each([
        ['refuses', refused],
        ['is silent', silent],
    ])('and a PC that %s', (_how, answer) => {
        it.each(PC_SCREENS)('%s waits calmly: no alarm, no address, no spinner', async (_name, node) => {
            const queryClient = await mount(node(), answer);
            expect(screen.queryAllByTestId('waits-for-pc').length).toBeGreaterThan(0);
            expect(alarms().map((n) => n.props.testID ?? n.props.accessibilityLabel)).toEqual([]);
            expect(screen.queryByText(/192\.168|Network request failed|Loading|Checking/)).toBeNull();
            expect(placeholdersOnScreen()).toBe(0);
            queryClient.clear();
        });
    });

    it('still shows a failure the PC answered with', async () => {
        usePcReachStore.setState({ reach: 'answered' });
        const Pane = SETTINGS_SECTIONS.images.pane;
        const queryClient = await mount(<Pane />, failing);
        expect(screen.getByTestId('images-load-error')).toBeTruthy();
        queryClient.clear();
    });

    /** A client that answers until the PC is taken away. */
    function goingAway() {
        const pc = { away: false };
        const client = new Proxy(createFakeClient({}), {
            get(target, key, receiver) {
                const value = Reflect.get(target, key, receiver);
                return typeof value === 'function' ? (...args: unknown[]) => (pc.away ? refused() : (value as (...a: unknown[]) => unknown).apply(target, args)) : value;
            },
        });
        return { pc, client };
    }

    async function takeAway(pc: { away: boolean }, queryClient: QueryClient) {
        pc.away = true;
        await act(async () => {
            usePcReachStore.setState({ reach: 'unreachable' });
            void queryClient.invalidateQueries();
            await jest.advanceTimersByTimeAsync(LIST_LOAD_TIMEOUT_MS);
        });
    }

    it.each([
        ['Documents', 'No documents yet', () => <DocumentsScreen />],
        ['Schedules', 'No scheduled tasks yet', () => <SchedulesScreen onOpenUnreadImages={jest.fn()} onOpenChat={jest.fn()} onOpenAutomations={jest.fn()} />],
        ['Connectors', 'No connectors yet', () => <ConnectorsScreen />],
    ])('%s keeps what it read, says as of when, and counts on', async (_name, known, node) => {
        usePcReachStore.setState({ reach: 'answered' });
        const { pc, client } = goingAway();
        const queryClient = await mount(node(), refused, client);
        expect(screen.getByText(known)).toBeTruthy();
        expect(screen.queryByTestId('shown-as-of')).toBeNull();
        await takeAway(pc, queryClient);
        expect(screen.getByText(known)).toBeTruthy();
        expect(screen.queryByTestId('waits-for-pc')).toBeNull();
        expect(screen.getByTestId('shown-as-of').props.children).toBe('Shown as of just now');
        await act(async () => void (await jest.advanceTimersByTimeAsync(5 * 60_000)));
        expect(screen.getByTestId('shown-as-of').props.children).toBe('Shown as of 5 minutes ago');
        queryClient.clear();
    });

    it('says as of when on no page that holds nothing', async () => {
        const queryClient = await mount(<ConnectorsScreen />, refused);
        expect(screen.queryByTestId('shown-as-of')).toBeNull();
        queryClient.clear();
    });
});
