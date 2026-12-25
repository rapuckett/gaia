// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import UnreachableGalleryRoute from '@/app/dev/unreachable';

import { UNREACHABLE_SCENES } from './devScenes';
import { PAGE_SCENES } from './pageScene';

let mockState: string | undefined;
let mockPage: string | undefined;
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    Redirect: () => null,
    useLocalSearchParams: () => ({ state: mockState, page: mockPage, section: mockPage === 'memory-settings' ? 'memory' : mockPage }),
    router: { push: jest.fn(), replace: jest.fn() },
    useFocusEffect: () => undefined,
    usePathname: () => '/',
    useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
    useNavigation: () => ({ canGoBack: () => false, goBack: jest.fn(), openDrawer: jest.fn(), toggleDrawer: jest.fn(), getParent: () => undefined }),
}));
// The real provider waits on font files the test environment doesn't have.
jest.mock('@/ui', () => {
    const actual = jest.requireActual('@/ui');
    const { SheetHost } = jest.requireActual('@/ui/overlays/SheetHost');
    const { SafeAreaProvider } = jest.requireActual('react-native-safe-area-context');
    const { createElement } = jest.requireActual('react');
    return {
        ...actual,
        UIProvider: ({ children }: { children: unknown }) =>
            createElement(
                SafeAreaProvider,
                { initialMetrics: { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } } },
                createElement(actual.ThemeProvider, null, createElement(SheetHost, null, children)),
            ),
    };
});
jest.mock('@/features/dev/devGallery', () => ({ devGalleryEnabled: () => true }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const hidden = { includeHiddenElements: true };

describeNative('/dev/unreachable', () => {
    it.each(Object.keys(UNREACHABLE_SCENES).filter((name) => name !== 'launch'))('shows the sign on %s', async (name) => {
        mockState = name;
        await render(<UnreachableGalleryRoute />);
        expect(await screen.findByTestId(name === 'drawer' ? 'unreachable-drawer-sign' : 'unreachable-sign', hidden, { timeout: 8000 })).toBeTruthy();
        if (name.startsWith('sheet')) expect(await screen.findByTestId('unreachable-check')).toBeTruthy();
    }, 15_000);

    // The picture script's pages: each must open on its fake PC and survive it going away.
    it.each(Object.keys(PAGE_SCENES))('opens %s, then loses the PC without an alarm or an address', async (page) => {
        mockState = undefined;
        mockPage = page;
        await render(<UnreachableGalleryRoute />);
        await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
        await act(async () => {
            (globalThis as { __gaiaPc?: (gone: boolean) => void }).__gaiaPc!(true);
            await new Promise((r) => setTimeout(r, 50));
        });
        expect(screen.queryByText(/192\.168|Connection refused/)).toBeNull();
        mockPage = undefined;
    }, 15_000);
});
