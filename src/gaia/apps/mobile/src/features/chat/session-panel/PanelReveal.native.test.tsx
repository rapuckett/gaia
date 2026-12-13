// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform, ScrollView, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaClientProvider } from '@/data';
import { UIProvider } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { ChatGallery } from '../ChatGallery';
import { useSessionPanelStore } from './panelStore';
import { SessionPanelGallery } from './SessionPanelGallery';

jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }), usePathname: () => '/dev/messages' }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('../header', () => ({ ChatHeader: () => null }));

// Where each view sits in the sheet's scroll content, as the device would measure it; Jest's views measure nothing.
const at: Record<string, number> = {};
const layout = (y: number, height: number) => ({ nativeEvent: { layout: { x: 0, y, width: 390, height } } });

(Platform.OS === 'web' ? describe.skip : describe)('the panel opened at a section (the scenes and "Change context size")', () => {
    let scrollTo: jest.SpyInstance;
    let measure: jest.SpyInstance;
    beforeEach(() => {
        scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo').mockImplementation(() => undefined);
        measure = jest
            .spyOn(View.prototype as unknown as { measureLayout: () => void }, 'measureLayout')
            .mockImplementation(function (this: { props: { testID?: string } }, _to: unknown, ok: (x: number, y: number) => void) {
                const y = this.props.testID ? at[this.props.testID] : undefined;
                if (y !== undefined) ok(0, y);
            } as never);
        useSessionPanelStore.setState({ scrollRequest: null, bodyHeight: 0 });
    });
    afterEach(async () => {
        scrollTo.mockRestore();
        measure.mockRestore();
        await act(() => sheetStore.reset());
    });

    const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
    const mount = async () => {
        await render(
            <SafeAreaProvider initialMetrics={metrics}>
                <UIProvider>
                    <SessionPanelGallery state="ctxSizeReloading" />
                </UIProvider>
            </SafeAreaProvider>,
        );
        const context = await screen.findByTestId('panel-section-context');
        await fireEvent(screen.getByTestId('session-panel-body'), 'layout', layout(0, 800));
        return context;
    };
    const lastY = () => (scrollTo.mock.calls.at(-1)?.[0] as { y: number } | undefined)?.y;

    it('asks for the reveal only once the sheet is open and its body laid out', async () => {
        await render(
            <SafeAreaProvider initialMetrics={metrics}>
                <UIProvider>
                    <SessionPanelGallery state="ctxSizeReloading" />
                </UIProvider>
            </SafeAreaProvider>,
        );
        await screen.findByTestId('panel-section-context');
        expect(useSessionPanelStore.getState().scrollRequest).toBeNull();
        await fireEvent(screen.getByTestId('session-panel-body'), 'layout', layout(0, 800));
        await waitFor(() => expect(useSessionPanelStore.getState().scrollRequest?.id).toBe('context'));
    });

    it('keeps Context at the top as the sections above it fill in', async () => {
        const context = await mount();
        // First commit: Environment and Documents are still loading, so Context sits high.
        at['panel-section-context'] = 260;
        await fireEvent(context, 'layout', layout(260, 40));
        await waitFor(() => expect(lastY()).toBe(260));

        // Their rows arrive and push Context down; the device reports the section's new place.
        at['panel-section-context'] = 980;
        await fireEvent(context, 'layout', layout(980, 320));
        await waitFor(() => expect(lastY()).toBe(980));
    });

    it('follows when only the panel body reports the growth (web reports no position-only moves)', async () => {
        const context = await mount();
        at['panel-section-context'] = 260;
        await fireEvent(context, 'layout', layout(260, 40));
        await waitFor(() => expect(lastY()).toBe(260));

        at['panel-section-context'] = 980;
        await fireEvent(screen.getByTestId('session-panel-body'), 'layout', layout(0, 1600));
        await waitFor(() => expect(lastY()).toBe(980));
    });

    it('stops following once the user touches the panel, and closing forgets the reveal', async () => {
        const context = await mount();
        at['panel-section-context'] = 260;
        await fireEvent(context, 'layout', layout(260, 40));
        await waitFor(() => expect(lastY()).toBe(260));

        const body = screen.getByTestId('session-panel-body');
        await fireEvent(body, 'touchStart');
        const calls = scrollTo.mock.calls.length;
        at['panel-section-context'] = 980;
        await fireEvent(body, 'layout', layout(0, 1600));
        await fireEvent(context, 'layout', layout(980, 320));
        expect(scrollTo).toHaveBeenCalledTimes(calls);

        await act(async () => useSessionPanelStore.getState().reveal('context'));
        await waitFor(() => expect(lastY()).toBe(980));
        await fireEvent.press(screen.getByTestId('sheet-scrim'));
        expect(useSessionPanelStore.getState().scrollRequest).toBeNull();
    });

    it("/dev/chat?state=panel-from-meter: the meter's Change context size opens the panel and keeps Context at the top", async () => {
        await render(
            <SafeAreaProvider initialMetrics={metrics}>
                <ChatGallery state="panel-from-meter" />
            </SafeAreaProvider>,
        );
        await fireEvent.press(await screen.findByTestId('context-meter'));
        await fireEvent.press(await screen.findByTestId('context-change-size'));
        const context = await screen.findByTestId('panel-section-context');
        at['panel-section-context'] = 260;
        await fireEvent(context, 'layout', layout(260, 40));
        await waitFor(() => expect(lastY()).toBe(260));

        // The sections above Context load after the panel opens; wait until every one has resolved.
        await waitFor(() => expect(screen.queryByText(/Checking…|Measuring…/)).toBeNull(), { timeout: 10_000 });
        at['panel-section-context'] = 980;
        await fireEvent(screen.getByTestId('session-panel-body'), 'layout', layout(0, 1600));
        await waitFor(() => expect(lastY()).toBe(980));
    }, 20_000);
});

(Platform.OS === 'web' ? describe.skip : describe)('/dev/chat?state=panel-from-meter inside the app, as the web gallery shows it', () => {
    const appQueries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    afterEach(async () => {
        await act(() => sheetStore.reset());
        appQueries.clear();
    });

    it("draws the panel with the scene's client, so every section loads", async () => {
        // The app's providers wrap every route; with no PC paired its client is null.
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <QueryClientProvider client={appQueries}>
                    <GaiaClientProvider client={null}>
                        <UIProvider>
                            <ChatGallery state="panel-from-meter" />
                        </UIProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>
            </SafeAreaProvider>,
        );
        await fireEvent.press(await screen.findByTestId('context-meter'));
        await fireEvent.press(await screen.findByTestId('context-change-size'));
        await screen.findByTestId('panel-section-context');
        await waitFor(() => expect(screen.queryByText(/Checking…|Measuring…/)).toBeNull(), { timeout: 10_000 });
    }, 20_000);
});
