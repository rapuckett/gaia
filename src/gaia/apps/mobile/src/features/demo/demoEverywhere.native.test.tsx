// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions, Linking, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { glossParts, stripIsolates } from '@webui/i18n/registry';
import { translator } from '@webui/i18n/translator';
import { ABOUT_DOCS_URL } from '@webui/utils/aboutLinks.core';

import { GaiaClientProvider } from '@/data/GaiaClientProvider';
import { PRIVACY_POLICY_URL } from '@/features/about/privacyPolicy';
import { AttachButton } from '@/features/composer/AttachButton';
import { PAIRING_ROUTES, ROUTES } from '@/features/nav/routes';
import { SECTION_ORDER } from '@/features/settings/sections';
import { GaiaNetworkError } from '@/api/errors';
import { useWaitsForPc, usePcReach, usePcReachStore } from '@/state/pcReach';
import { GateReachProvider, useReachToSend } from '@/features/setup/gateReach';
import { PcReachHost } from '@/features/setup/PcReachHost';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { UnreachableHost } from '@/features/unreachable/UnreachableHost';
import { UnreachableSign } from '@/features/unreachable/UnreachableSign';
import { useConnectionStore } from '@/state/connection';
import { useDemoStore } from '@/state/demo';
import { useLocaleStore } from '@/state/locale';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { AWAY, PAGES } from '@/test-support/demoPages';
import { Button, CalmFailures, HeaderTagProvider, Sheet, Text, UIProvider } from '@/ui';
import { space } from '@/ui/tokens/space';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { themeColors, withDerivedColors } from '@/ui/theme/appearance';
import { useAppearance } from '@/ui/theme/appearanceStore';

import { createDemoClient } from './demoClient';
import { DemoConnect } from './DemoConnect';
import { DemoIntro } from './DemoIntro';
import { DemoPill } from './DemoPill';
import { LeaveDemoRow } from './LeaveDemoRow';
import { PairingRoute } from './PairingRoute';
import { motion } from '@/ui/tokens/generated';

let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => {
    const router = { push: jest.fn(), replace: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => false, canDismiss: () => false, dismissAll: jest.fn(), dismissTo: jest.fn(), setParams: jest.fn() };
    const openDrawer = jest.fn();
    return {
        router,
        openDrawer,
        useRouter: () => router,
        useIsFocused: () => true,
        usePathname: () => '/',
        useSegments: () => [],
        useLocalSearchParams: () => mockParams,
        useGlobalSearchParams: () => mockParams,
        useNavigation: () => ({ openDrawer, addListener: () => () => undefined, setOptions: jest.fn(), getState: () => ({ routes: [] }), dispatch: jest.fn() }),
        useFocusEffect: jest.fn(),
        Redirect: ({ href }: { href: string }) => jest.requireActual('react').createElement(jest.requireActual('react-native').Text, null, `to ${href}`),
    };
});
jest.mock('@/features/voice/pairRoute', () => ({ openPairing: async () => jest.requireMock('expo-router').router.push('/pair') }));
const mockShared = jest.fn(async () => undefined);
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: mockShared }));
const mockBrowser = jest.fn(async (_url: string) => ({ type: 'opened' }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: (url: string) => mockBrowser(url) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: async () => true, getStringAsync: async () => '', hasStringAsync: async () => false }));
const mockRefused: string[] = [];
jest.mock('./refusal', () => {
    const real = jest.requireActual('./refusal');
    return {
        ...real,
        refusal: (method: string) => {
            mockRefused.push(method);
            return real.refusal(method);
        },
    };
});
/** Every way this app's own code can reach another machine, by the name of the door that was tried. */
const mockReached: string[] = [];
jest.mock('../../../modules/gaia-transport', () => ({
    transportAvailable: true,
    GaiaTransport: new Proxy({}, {
        get: (_, name) => () => {
            mockReached.push(`transport.${String(name)}`);
            throw new Error(`the demo used the transport: ${String(name)}`);
        },
    }),
}));
jest.mock('../../../modules/gaia-push', () => ({
    gaiaPush: () => {
        mockReached.push('push module');
        throw new Error('the demo used push');
    },
}));
jest.mock('expo/fetch', () => ({
    fetch: () => {
        mockReached.push('expo/fetch');
        return Promise.reject(new Error('the demo asked the network'));
    },
}));
jest.mock('expo-router/drawer', () => ({ useDrawerStatus: () => 'closed' }));

const t = translator('en');
const { router, openDrawer } = jest.requireMock<{ router: Record<string, jest.Mock>; openDrawer: jest.Mock }>('expo-router');
const openURL = jest.spyOn(Linking, 'openURL').mockImplementation(async () => undefined as never);
const { palette, custom } = useAppearance.getInitialState();
const RED = (['light', 'dark'] as const).flatMap((scheme) => { const { danger, dangerDim } = withDerivedColors(themeColors(scheme, palette, custom)); return [danger, dangerDim]; });
const NO_WAIT = { step: 0, word: 0 };
let queries: QueryClient;
const doors = { fetch: global.fetch, XMLHttpRequest: global.XMLHttpRequest, WebSocket: global.WebSocket };
/** Stands in for a constructor that opens a connection. */
const trap = (name: string) =>
    function Trap() {
        mockReached.push(name);
        throw new Error(`the demo opened a ${name}`);
    };

function App({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={queries}>
                <GaiaClientProvider client={createDemoClient(NO_WAIT)}>
                    <HeaderTagProvider tag={<DemoPill />}>
                        <CalmFailures on>
                            <UIProvider>{children}</UIProvider>
                        </CalmFailures>
                    </HeaderTagProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>
    );
}

const TAPPABLE = ['button', 'switch', 'checkbox', 'radio', 'tab', 'menuitem', 'link'] as const;

/** Taps whose answer this test can't see, and what the person sees instead. */
const UNSEEN: Record<string, string> = {
    Go: 'the folder picker already lists the folder in its path field',
    'session-copy-id': 'its icon turns into a check for a moment, and icons are not drawn in this test',
    Documents: 'a quick link to the folder the list already shows',
};

type Node = ReturnType<typeof screen.getByRole>;

const nameOf = (node: Node) => String(node.props.testID ?? node.props.accessibilityLabel ?? within(node).queryAllByText(/./).map((n) => n.props.children).join(' '));
const isDisabled = (node: Node) => !!(node.props['aria-disabled'] || node.props.accessibilityState?.disabled);
/** What is already picked stays picked. */
const chosen = (node: Node) => !!(node.props['aria-checked'] || node.props['aria-selected'] || node.props.accessibilityState?.selected || node.props.accessibilityState?.checked);

/** What the person can see, and where the app was sent. */
const plain = (key: string, value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
    // Host nodes only: a prop can hold a React element or a ref, which lead back to the whole tree.
    const kind = (value as { $$typeof?: symbol }).$$typeof;
    if (kind ? kind !== Symbol.for('react.test.json') : value.constructor !== Object) return undefined;
    return key.startsWith('_') ? undefined : value;
};
const seen = () => JSON.stringify([screen.toJSON(), Object.values(router).map((f) => f.mock?.calls.length), openDrawer.mock.calls.length, openURL.mock.calls.length, mockShared.mock.calls.length, mockBrowser.mock.calls.length], plain);

const REFUSALS = (['needs.pair', 'needs.keys', 'needs.token', 'needs.models', 'needs.attach'] as const).map((k) => t(`mobileApp.demo.${k}`)).concat(t('mobileApp.noPc.needs'));

/** What the demo refused since the last call, when no text on the screen says that it needs the PC. */
function refusedInSilence(): string[] {
    const refused = mockRefused.splice(0);
    return REFUSALS.some((text) => screen.queryAllByText(text, { exact: false }).length > 0) ? [] : refused;
}

/** Refusals shown in red: the text itself, or the box around it. */
function redRefusals(): string[] {
    return REFUSALS.flatMap((text) => screen.queryAllByText(text, { exact: false })).flatMap((node) => {
        for (let n: Node | null = node, up = 0; n && up < 6; n = n.parent as Node | null, up++) {
            const style = StyleSheet.flatten(n.props.style) as { color?: string; backgroundColor?: string } | undefined;
            if (RED.some((c) => c === style?.color || c === style?.backgroundColor)) return [nameOf(node)];
        }
        return [];
    });
}

// Long enough for a closed sheet to finish fading out.
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, motion.duration.Fast + 30)));

beforeEach(() => {
    mockParams = {};
    mockRefused.length = 0;
    jest.clearAllMocks();
    mockReached.length = 0;
    Object.assign(global, {
        fetch: () => {
            mockReached.push('fetch');
            return Promise.reject(new Error('the demo asked the network'));
        },
        XMLHttpRequest: trap('XMLHttpRequest'),
        WebSocket: trap('WebSocket'),
    });
    queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    useDemoStore.setState({ ...useDemoStore.getInitialState(), phase: 'on' });
});
afterEach(async () => {
    queries.clear();
    await act(async () => useDemoStore.setState(useDemoStore.getInitialState()));
    Object.assign(global, doors);
    expect(mockReached).toEqual([]);
});

describe('the Demo pill', () => {
    it('has a page here for every route the demo can open', () => {
        const open = ROUTES.filter((r) => !r.startsWith('dev/') && !PAIRING_ROUTES.includes(r));
        expect([...Object.keys(PAGES), ...Object.keys(AWAY)].sort()).toEqual([...open].sort());
    });

    const pages = Object.entries(PAGES).flatMap(([route, list]) => list.map((page, i) => ({ name: `${route} ${page.params?.section ?? i}`, ...page })));
    it.each(pages)('shows on $name', async ({ load, params }) => {
        mockParams = params ?? {};
        const Page = load().default;
        await render(<App><Page /></App>);
        await settle();
        expect(screen.getAllByTestId('demo-pill').length).toBeGreaterThan(0);
    });

    it.each(pages)('answers every tap on $name', async ({ load, params }) => {
        mockParams = params ?? {};
        useDemoStore.setState({ introSeen: true });
        const Page = load().default;
        await render(<App><Page /></App>);
        await settle();
        const silent = new Set<string>();
        const pressed = new Set<string>();
        const unexplained = new Set(refusedInSilence().map((method) => `opening the page: ${method}`));
        for (const role of TAPPABLE) {
            const count = screen.queryAllByRole(role).length;
            for (let i = 0; i < count; i++) {
                const target = screen.queryAllByRole(role)[i];
                if (!target) continue;
                const name = nameOf(target);
                // The demo's own buttons lead out of it, and have their tests below.
                const id = target.props.testID as string | undefined;
                // A row that appears moves the others along, so one could be pressed twice.
                if (id?.startsWith('demo-') || isDisabled(target) || (id && pressed.has(id))) continue;
                if (id) pressed.add(id);
                const before = seen();
                await fireEvent.press(target);
                await settle();
                if (seen() === before && !chosen(target)) silent.add(name);
                for (const method of refusedInSilence()) unexplained.add(`${name}: ${method}`);
                expect(redRefusals()).toEqual([]);
                expect(seen()).not.toContain('"secureTextEntry":true');
            }
        }
        expect({ silent: [...silent].filter((name) => !(name in UNSEEN)), unexplained: [...unexplained] }).toEqual({ silent: [], unexplained: [] });
        expect(screen.queryByText(t('errorBoundary.title'))).toBeNull();
        expect(useDemoStore.getState().phase).toBe('on');
    });

    // The one paired PC a demo can start with: every other one keeps it from starting (see AppSession.native.test).
    it.each(pages)('asks no network on $name while a PC is still being forgotten', async ({ load, params }) => {
        mockParams = params ?? {};
        useConnectionStore.setState({ connection: null, restored: true, forgottenPc: { id: 'a1'.repeat(16), name: 'Studio PC' } });
        const Page = load().default;
        await render(<App><Page /></App>);
        await settle();
        expect(screen.getAllByTestId('demo-pill').length).toBeGreaterThan(0);
        useConnectionStore.setState(useConnectionStore.getInitialState());
    });

    it('drafts a report of a sample answer in the mail app, which says it came from the demo', async () => {
        mockParams = { id: 'demo-garden' };
        const Page = PAGES['chat/[id]']![0]!.load().default;
        await render(<App><Page /></App>);
        await settle();
        await fireEvent.press(screen.getAllByTestId('reply-more').at(-1)!);
        await settle();
        await fireEvent.press(screen.getByText(t('mobileApp.answerReport.action')));
        await settle();
        expect(openURL).toHaveBeenCalledTimes(1);
        const link = openURL.mock.calls[0]![0];
        expect(link).toMatch(/^mailto:support@extropolis\.ai\?/);
        expect(decodeURIComponent(link)).toContain('This answer came from the GAIA demo.');
    });

    it.each(Object.keys(AWAY))('is not needed on %s, which goes back to the start', async (route) => {
        const Page = AWAY[route]!().default;
        await render(<App><Page /></App>);
        expect(screen.getByText('to /')).toBeTruthy();
    });

    it('is small, but takes a tap 44 pt tall', async () => {
        await render(<App><DemoPillHost /></App>);
        const pill = screen.getByRole('button', { name: t('mobileApp.demo.pillLabel') });
        await fireEvent(screen.queryByTestId('demo-pill-clip') ?? pill, 'layout', { nativeEvent: { layout: { width: 50, height: 24 } } });
        expect(StyleSheet.flatten(pill.props.style).minHeight).toBeUndefined();
        const { top, bottom } = screen.getByTestId('demo-pill').props.hitSlop;
        expect(24 + top + bottom).toBeGreaterThanOrEqual(44);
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
    const saved = Dimensions.get('window');
    const windowIs = (height: number, fontScale: number) => Dimensions.set({ window: { ...saved, width: 390, height, fontScale } });
    afterEach(() => Dimensions.set({ window: saved }));

    it.each([
        ['in full where there is room', 844, 1, 'body'],
        ['in short on a short window', 667, 1, 'bodyShort'],
        ['in short at a large text size, however tall the window', 844, 3.1, 'bodyShort'],
    ] as const)('explains itself %s', async (_name, height, fontScale, key) => {
        windowIs(height, fontScale);
        await render(<App><DemoIntro /></App>);
        expect(screen.getByText(t(`mobileApp.demo.${key}`))).toBeTruthy();
    });

    it('shows the note whole however little room the chat has, never clipped or scrolled inside', async () => {
        windowIs(568, 3.1);
        mockParams = { id: 'demo-garden' };
        const Page = PAGES['chat/[id]']![0]!.load().default;
        await render(<App><Page /></App>);
        await settle();
        const laidOut = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 375, height } } });
        await laidOut('screen-room', 360);
        await laidOut('chat-footer-above', 60);
        await laidOut('chat-footer-below', 120);
        expect(screen.queryByTestId('demo-intro-text-scroll')).toBeNull();
        for (const id of ['demo-intro', 'demo-intro-text']) expect(StyleSheet.flatten(screen.getByTestId(id).props.style).maxHeight).toBeUndefined();
        const note = within(screen.getByTestId('demo-intro'));
        expect(note.getByTestId('demo-intro-pair')).toBeTruthy();
        expect(note.getByTestId('demo-intro-close')).toBeTruthy();
        for (const key of ['bodyShort', 'pair'] as const) {
            const words = note.getByText(t(`mobileApp.demo.${key}`));
            expect(words.props.maxFontSizeMultiplier).toBe(TITLE_MAX_FONT_SCALE);
            expect(words.props.numberOfLines).toBeUndefined();
        }
    });

    it('takes the chips and the chat title away while the note does not fit whole, and gives them back', async () => {
        windowIs(568, 3.1);
        mockParams = { id: 'demo-garden' };
        const Page = PAGES['chat/[id]']![0]!.load().default;
        await render(<App><Page /></App>);
        await settle();
        const laidOut = (id: string, height: number) => fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });
        const title = screen.getByTestId('chat-title').props.accessibilityLabel as string;
        await laidOut('screen-room', 600);
        await laidOut('chat-title-room', 100);
        await laidOut('demo-chip-room', 56);
        await laidOut('chat-footer-above', 56);
        await laidOut('chat-footer-below', 120);
        await laidOut('demo-intro', 200);
        expect(screen.getByTestId('demo-chip')).toBeTruthy();
        expect(screen.getByTestId('chat-title')).toBeTruthy();

        await laidOut('screen-room', 340);
        expect(screen.queryByTestId('demo-chip')).toBeNull();
        expect(screen.queryByTestId('chat-title')).toBeNull();
        expect(title).toContain(screen.getByTestId('chat-title-unseen').props.accessibilityLabel);

        // The room the title left and the footer without its chip must not bring either back.
        await laidOut('screen-room', 440);
        await laidOut('chat-footer-above', 0);
        expect(screen.queryByTestId('demo-chip')).toBeNull();
        expect(screen.queryByTestId('chat-title')).toBeNull();

        await act(async () => useDemoStore.setState({ introSeen: true }));
        await settle();
        expect(screen.getByTestId('demo-chip')).toBeTruthy();
        expect(screen.getByTestId('chat-title')).toBeTruthy();
    });

    it('stops the English under the translated note at one and a half times its size', async () => {
        windowIs(568, 3.1);
        useLocaleStore.setState({ locale: 'ar' });
        try {
            await render(<App><DemoIntro /></App>);
            for (const key of ['bodyShort', 'pair'] as const) {
                const parts = glossParts(translator('ar')(`mobileApp.demo.${key}`))!;
                const english = parts.filter((part) => part.gloss).map((part) => stripIsolates(part.text).trim().slice(1, -1)).join(' ');
                expect(screen.getByText(english).props.maxFontSizeMultiplier).toBe(1.5);
                const own = parts.filter((part) => !part.gloss).map((part) => part.text).join('').trim();
                expect(screen.getByText(own, { exact: false }).props.maxFontSizeMultiplier).toBe(TITLE_MAX_FONT_SCALE);
            }
        } finally {
            useLocaleStore.setState(useLocaleStore.getInitialState());
        }
    });

    it.each([
        ['no title', undefined, space.sm],
        ['a title', 'Title', 0],
    ])('keeps the pill clear of what follows in a sheet with %s', async (_name, title, gap) => {
        await render(<App><Sheet open onClose={jest.fn()} title={title}><Text role="body">first line</Text></Sheet></App>);
        expect(screen.getByTestId('sheet-tag')).toHaveStyle({ paddingVertical: gap });
    });

    it('explains itself once, until it is closed', async () => {
        windowIs(844, 1);
        await render(<App><DemoIntro /></App>);
        expect(screen.getByText(t('mobileApp.demo.body'))).toBeTruthy();
        await fireEvent.press(screen.getByLabelText(t('banner.dismiss')));
        await waitFor(() => expect(useDemoStore.getState().introSeen).toBe(true));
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
        await fireEvent.press(screen.getByTestId('composer-menu-photo'));
        expect(screen.getByText(t('mobileApp.demo.needs.attach'))).toBeTruthy();
    });

    it('takes a long paste as typed text, and offers no file for it, which would be written to disk', async () => {
        mockParams = { id: 'demo-garden' };
        const Page = PAGES['chat/[id]']![0]!.load().default;
        await render(<App><Page /></App>);
        await settle();
        const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
        await fireEvent.changeText(screen.getByTestId('composer-input'), long);
        expect(screen.queryByTestId('composer-paste-offer')).toBeNull();
        expect(screen.getByTestId('composer-input').props.value).toBe(long);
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

describe('the PC in the demo', () => {
    function Reach() {
        return <Text>{JSON.stringify([usePcReach(), useWaitsForPc(), useReachToSend()])}</Text>;
    }

    const pressed = jest.fn();
    function Held() {
        return <Button locked={useNeedsPc()} label="Save" onPress={pressed} testID="held" />;
    }

    it('counts as there, even if a sample read fails or the launch check says otherwise', async () => {
        const client = createDemoClient(NO_WAIT);
        const lost = Object.create(client, { getSystemStatus: { value: () => Promise.reject(new GaiaNetworkError('/api/system/status', new Error('gone'))) } }) as typeof client;
        await render(
            <App>
                <GaiaClientProvider client={lost}>
                    <GateReachProvider value="unreachable">
                        <PcReachHost />
                        <Reach />
                        <Held />
                        <UnreachableHost />
                        <UnreachableSign />
                    </GateReachProvider>
                </GaiaClientProvider>
            </App>,
        );
        await settle();
        expect(screen.getByText('["answered",false,"answered"]')).toBeTruthy();
        expect(usePcReachStore.getState()).toEqual({ reach: 'answered', catchingUp: false });
        // Nothing is dimmed or held, and no sign says the PC is away.
        await fireEvent.press(screen.getByTestId('held'));
        expect(pressed).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(t('mobileApp.unreachable.needsPc'))).toBeNull();
        expect(useUnreachableSignStore.getState().shown).toBe(false);
    });
});

describe('About in the demo', () => {
    it('opens its links in the browser and a draft to support in the mail app', async () => {
        mockParams = { section: 'about' };
        const Page = PAGES.settings![1 + SECTION_ORDER.indexOf('about')]!.load().default;
        await render(<App><Page /></App>);
        await settle();
        for (const key of ['mobileApp.about.privacy', 'settings.about.docs', 'settings.about.license'] as const) await fireEvent.press(screen.getByText(t(key)));
        await fireEvent.press(screen.getByTestId('about-support'));
        await settle();
        expect(mockBrowser.mock.calls.map(([url]) => url)).toEqual([PRIVACY_POLICY_URL, ABOUT_DOCS_URL, expect.stringMatching(/LICENSE/)]);
        expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/^mailto:/));
    });
});

describe('Safety and privacy in the demo', () => {
    it('says the chats are made up, not that a PC stores them or answers, and lists no allowed provider', async () => {
        mockParams = { section: 'privacy' };
        const Page = PAGES.settings![1 + SECTION_ORDER.indexOf('privacy')]!.load().default;
        await render(<App><Page /></App>);
        await settle();
        expect(screen.getByText(t('mobileApp.demo.bodyShort'))).toBeTruthy();
        for (const key of ['settings.privacy.stays', 'settings.privacy.local', 'settings.privacy.unknown', 'cloudConsent.allowedTitle'] as const) {
            expect(screen.queryByText(t(`mobileApp.${key}`))).toBeNull();
        }
    });
});
