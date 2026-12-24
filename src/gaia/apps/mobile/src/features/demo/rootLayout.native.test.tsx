// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';

import RootLayout from '@/app/_layout';
import { useConnectionStore } from '@/state/connection';
import { endDemo, useDemoStore } from '@/state/demo';
import { useLocaleStore } from '@/state/locale';

const mockReached: string[] = [];

jest.mock('../../../modules/gaia-transport', () => ({
    transportAvailable: true,
    GaiaTransport: new Proxy({}, {
        get: (_, name) => (...args: unknown[]) => {
            mockReached.push(`transport.${String(name)}`);
            throw new Error(`the demo used the transport: ${String(name)} ${args.length}`);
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
jest.mock('expo-notifications', () => new Proxy({ __esModule: true }, {
    get: (own, name) => (name in own ? Reflect.get(own, name) : typeof name === 'string' && /^[a-z]/.test(name) && name !== 'then'
        ? () => {
            mockReached.push(`expo-notifications.${name}`);
            return Promise.resolve(null);
        }
        : undefined),
}));
jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('@/platform/preloadFonts', () => ({ preloadFonts: () => undefined }));
jest.mock('@/features/files/shareTemp', () => ({ ...jest.requireActual('@/features/files/shareTemp'), sweepTempFiles: () => undefined }));
// The routes have their own test (demoEverywhere); here a chat screen stands in for them, inside everything the layout puts around it.
jest.mock('@/features/nav/AppNavigator', () => {
    const { createElement } = jest.requireActual('react');
    const { Text } = jest.requireActual('react-native');
    return {
        AppNavigator: () => {
            const { useGaiaClient } = jest.requireActual('@/data');
            const { useSessions } = jest.requireActual('@/data');
            const { HeaderTag, useCalmFailures } = jest.requireActual('@/ui');
            const client = useGaiaClient();
            const chats = useSessions().data?.sessions?.length ?? 0;
            return [
                createElement(HeaderTag, { key: 'tag' }),
                createElement(Text, { key: 'text' }, `client ${client ? 'yes' : 'no'}, chats ${chats}, calm ${useCalmFailures()}`),
            ];
        },
    };
});
// Only the paired test skips the startup check, which waits for a real PC's answer.
let mockSkipSetup = false;
jest.mock('@/features/setup/SetupGate', () => {
    const real = jest.requireActual('@/features/setup/SetupGate');
    const { createElement, Fragment } = jest.requireActual('react');
    return { ...real, SetupGate: (props: { children: unknown }) => createElement(mockSkipSetup ? Fragment : real.SetupGate, mockSkipSetup ? null : props, props.children) };
});
jest.mock('@/features/push/PushHost', () => ({ PushHost: () => jest.requireActual('react').createElement(jest.requireActual('react-native').View, { testID: 'push-host' }) }));
jest.mock('expo-router', () => {
    const router = { push: jest.fn(), replace: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => false };
    return {
        router,
        useRouter: () => router,
        useIsFocused: () => true,
        usePathname: () => '/',
        useSegments: () => [],
        useLocalSearchParams: () => ({}),
        useGlobalSearchParams: () => ({}),
        useNavigation: () => ({ addListener: () => () => undefined }),
        useFocusEffect: () => undefined,
    };
});

const PC = { baseUrl: 'https://192.168.1.20:4243', pcId: 'a1'.repeat(16), pinned: true as const };
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 60)));

beforeEach(async () => {
    useLocaleStore.setState({ hydrated: true, locale: 'en' });
    useConnectionStore.setState({ connection: null, restored: true, removedFrom: null, forgottenPc: null });
    mockReached.length = 0;
    mockSkipSetup = false;
});
afterEach(async () => {
    await act(async () => endDemo(false));
    await settle();
    useConnectionStore.setState({ connection: null });
});

it('runs the whole app in the demo on the sample client, with the pill and no push, and reaches no PC', async () => {
    await render(<View><RootLayout /></View>);
    await settle();
    mockReached.length = 0;
    await act(async () => useDemoStore.setState({ phase: 'entering' }));
    await settle();
    await settle();

    expect(useDemoStore.getState().phase).toBe('on');
    expect(screen.getByText('client yes, chats 8, calm true')).toBeTruthy();
    expect(screen.getByTestId('demo-pill')).toBeTruthy();
    expect(screen.queryByTestId('push-host')).toBeNull();
    expect(mockReached).toEqual([]);
});

it('gives a paired phone push, and no pill or calm failures', async () => {
    mockSkipSetup = true;
    useConnectionStore.setState({ connection: PC });
    await render(<View><RootLayout /></View>);
    await settle();
    expect(screen.getByTestId('push-host', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('demo-pill')).toBeNull();
    expect(mockReached).not.toEqual([]);
});
