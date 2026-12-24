// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ComponentType, ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@webui/i18n/translator';

import { GaiaClientProvider } from '@/data/GaiaClientProvider';
import { AttachButton } from '@/features/composer/AttachButton';
import { LIBRARY_ROUTE, PAIRING_ROUTES, ROUTES } from '@/features/nav/routes';
import { useDemoStore } from '@/state/demo';
import { HeaderTagProvider, Sheet, Text, UIProvider } from '@/ui';

import { createDemoClient } from './demoClient';
import { DemoConnect } from './DemoConnect';
import { DemoIntro } from './DemoIntro';
import { DemoPill } from './DemoPill';
import { LeaveDemoRow } from './LeaveDemoRow';
import { PairingRoute } from './PairingRoute';

let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => {
    const router = { push: jest.fn(), replace: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => false, canDismiss: () => false, dismissAll: jest.fn(), setParams: jest.fn() };
    return {
        router,
        useRouter: () => router,
        useIsFocused: () => true,
        usePathname: () => '/',
        useSegments: () => [],
        useLocalSearchParams: () => mockParams,
        useGlobalSearchParams: () => mockParams,
        useNavigation: () => ({ openDrawer: jest.fn(), addListener: () => () => undefined, setOptions: jest.fn(), getState: () => ({ routes: [] }), dispatch: jest.fn() }),
        useFocusEffect: jest.fn(),
        Redirect: ({ href }: { href: string }) => jest.requireActual('react').createElement(jest.requireActual('react-native').Text, null, `to ${href}`),
    };
});
jest.mock('expo-router/drawer', () => ({ useDrawerStatus: () => 'closed' }));

/* eslint-disable @typescript-eslint/no-require-imports */
const PAGES: Record<string, { load: () => { default: ComponentType }; params?: Record<string, string> }[]> = {
    index: [{ load: () => require('@/app/index') }],
    new: [{ load: () => require('@/app/new') }],
    connectors: [{ load: () => require('@/app/connectors') }],
    schedules: [{ load: () => require('@/app/schedules') }],
    settings: [
        { load: () => require('@/app/settings/index') },
        { load: () => require('@/app/settings/[section]'), params: { section: 'general' } },
        { load: () => require('@/app/settings/licenses/index') },
    ],
    [LIBRARY_ROUTE]: [
        { load: () => require('@/app/(library)/documents') },
        { load: () => require('@/app/(library)/files'), params: { chat: 'demo-notes' } },
        { load: () => require('@/app/(library)/file-preview'), params: { chat: 'demo-notes', path: 'demo-none.md' } },
    ],
    logs: [{ load: () => require('@/app/logs') }],
    notifications: [{ load: () => require('@/app/notifications') }],
    memory: [{ load: () => require('@/app/memory') }],
    usage: [{ load: () => require('@/app/usage') }],
    'chat/[id]': [{ load: () => require('@/app/chat/[id]'), params: { id: 'demo-garden' } }],
};

/** On-device chat is hidden in the demo, so these send the person back to the start screen. */
const AWAY: Record<string, () => { default: ComponentType }> = {
    offline: () => require('@/app/offline'),
    'offline-eval': () => require('@/app/offline-eval'),
};
/* eslint-enable @typescript-eslint/no-require-imports */

const t = translator('en');
const NO_WAIT = { step: 0, word: 0 };
let queries: QueryClient;
const network = jest.fn(() => Promise.reject(new Error('the demo asked the network')));
const realFetch = global.fetch;

function App({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={queries}>
                <GaiaClientProvider client={createDemoClient(NO_WAIT)}>
                    <HeaderTagProvider tag={<DemoPill />}>
                        <UIProvider>{children}</UIProvider>
                    </HeaderTagProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>
    );
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
    mockParams = {};
    jest.clearAllMocks();
    global.fetch = network as never;
    queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    useDemoStore.setState({ ...useDemoStore.getInitialState(), phase: 'on' });
});
afterEach(async () => {
    queries.clear();
    await act(async () => useDemoStore.setState(useDemoStore.getInitialState()));
    global.fetch = realFetch;
    expect(network).not.toHaveBeenCalled();
});

describe('the Demo pill', () => {
    it('has a page here for every route the demo can open', () => {
        const open = ROUTES.filter((r) => !r.startsWith('dev/') && !PAIRING_ROUTES.includes(r));
        expect([...Object.keys(PAGES), ...Object.keys(AWAY)].sort()).toEqual([...open].sort());
    });

    const pages = Object.entries(PAGES).flatMap(([route, list]) => list.map((page, i) => ({ name: `${route} ${i}`, ...page })));
    it.each(pages)('shows on $name', async ({ load, params }) => {
        mockParams = params ?? {};
        const Page = load().default;
        await render(<App><Page /></App>);
        await settle();
        expect(screen.getAllByTestId('demo-pill').length).toBeGreaterThan(0);
    });

    it.each(pages)('takes a tap on everything on $name without breaking', async ({ load, params }) => {
        mockParams = params ?? {};
        useDemoStore.setState({ introSeen: true });
        const Page = load().default;
        await render(<App><Page /></App>);
        await settle();
        const count = screen.queryAllByRole('button').length;
        for (let i = 0; i < count; i++) {
            const button = screen.queryAllByRole('button')[i];
            // The demo's own buttons lead out of it, and have their tests below.
            if (!button || String(button.props.testID).startsWith('demo-')) continue;
            await fireEvent.press(button);
            await settle();
        }
        expect(screen.queryByText(t('errorBoundary.title'))).toBeNull();
        expect(useDemoStore.getState().phase).toBe('on');
    });

    it.each(Object.keys(AWAY))('is not needed on %s, which goes back to the start', async (route) => {
        const Page = AWAY[route]!().default;
        await render(<App><Page /></App>);
        expect(screen.getByText('to /')).toBeTruthy();
    });

    it('shows on a sheet, with or without a title, but not on its own', async () => {
        await render(<App><Sheet open onClose={jest.fn()}><Text role="body">bare</Text></Sheet></App>);
        expect(within(screen.getByTestId('sheet-host-overlay')).getByTestId('demo-pill')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('demo-pill'));
        await settle();
        expect(screen.getByText(t('mobileApp.demo.title'))).toBeTruthy();
        expect(screen.getAllByTestId('demo-pill', { includeHiddenElements: true })).toHaveLength(1);
    });

    it('leaves at once with nothing changed, and asks first otherwise', async () => {
        await render(<App><DemoPillHost /></App>);
        await fireEvent.press(screen.getByTestId('demo-pill'));
        await fireEvent.press(screen.getByTestId('demo-pair'));
        await settle();
        expect(useDemoStore.getState()).toMatchObject({ phase: 'leaving', pairNext: true });

        await act(async () => useDemoStore.setState({ phase: 'on', changed: true }));
        await settle();
        await fireEvent.press(screen.getByTestId('demo-pill'));
        await fireEvent.press(screen.getByTestId('demo-pair'));
        expect(useDemoStore.getState().phase).toBe('on');
        expect(screen.getByText(t('mobileApp.demo.leaveBody'))).toBeTruthy();
        await fireEvent.press(screen.getByTestId('demo-leave-yes'));
        await settle();
        expect(useDemoStore.getState().phase).toBe('leaving');
    });
});

function DemoPillHost() {
    return <DemoPill />;
}

describe('what the demo says', () => {
    it('explains itself once, until it is closed', async () => {
        await render(<App><DemoIntro /></App>);
        expect(screen.getByText(t('mobileApp.demo.body'))).toBeTruthy();
        await fireEvent.press(screen.getByLabelText(t('banner.dismiss')));
        expect(useDemoStore.getState().introSeen).toBe(true);
    });

    it('is left from Settings, and that row is there only in the demo', async () => {
        await render(<App><LeaveDemoRow /></App>);
        await fireEvent.press(screen.getByTestId('demo-leave'));
        await settle();
        expect(useDemoStore.getState()).toMatchObject({ phase: 'leaving', pairNext: false });
        await act(async () => useDemoStore.setState({ phase: 'off' }));
        expect(screen.queryByTestId('demo-leave')).toBeNull();
    });

    it('says why there are no PCs, instead of leaving on its own', async () => {
        await render(<App><PairingRoute list>{null}</PairingRoute></App>);
        expect(screen.getByText(t('mobileApp.demo.needs.pair'))).toBeTruthy();
        expect(useDemoStore.getState().phase).toBe('on');
    });

    it('says signing in and attaching need the PC', async () => {
        await render(<App><DemoConnect name="GitHub" label="Connect" testID="c" /><AttachButton attach={{ onPick: jest.fn(), onError: jest.fn() }} initialOpen /></App>);
        await fireEvent.press(screen.getByTestId('c', { includeHiddenElements: true }));
        expect(screen.getByTestId('c-needs-pc', { includeHiddenElements: true })).toBeTruthy();
        expect(screen.getByText(t('mobileApp.demo.needs.attach'))).toBeTruthy();
    });

    it('names what each kind of refused call needs, and asks before leaving only after a change', async () => {
        const client = createDemoClient(NO_WAIT);
        await expect(client.addProvider({} as never)).rejects.toMatchObject({ messageKey: 'mobileApp.demo.needs.keys' });
        await expect(client.downloadModel('m')).rejects.toMatchObject({ messageKey: 'mobileApp.demo.needs.models' });
        await client.listSessions();
        expect(useDemoStore.getState().changed).toBe(false);
        await client.deleteSession('demo-garden');
        expect(useDemoStore.getState().changed).toBe(true);
    });
});
