// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { NavigationContext } from 'expo-router/build/react-navigation/native/index';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { UIProvider } from '@/ui';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { useSessionPanelStore } from './panelStore';
import { SessionPanelGallery, type SessionPanelGalleryState } from './SessionPanelGallery';

jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }), usePathname: () => '/dev/messages' }));

const mount = (state: SessionPanelGalleryState) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <UIProvider>
                <SessionPanelGallery state={state} />
            </UIProvider>
        </SafeAreaProvider>,
    );

(Platform.OS === 'web' ? describe.skip : describe)('/dev/messages panel changes scenes', () => {
    it('chgReview opens the review sheet that chgList leaves closed', async () => {
        await mount('chgReview');
        expect(await screen.findByText("Review this chat's changes")).toBeTruthy();
    });

    it('chgList shows the list without the review sheet', async () => {
        await mount('chgList');
        await screen.findByTestId('changes-body');
        expect(screen.queryByText("Review this chat's changes")).toBeNull();
    });

    it('loaded reads the folders and the model with no session error', async () => {
        await mount('loaded');
        expect((await screen.findAllByText(/Gemma 4 E4B/)).length).toBeGreaterThan(0);
        expect(screen.queryByText(/Session not found|Not known yet/)).toBeNull();
    });

    it('runsOnCpp says it runs on gaiacpp, with no folder error', async () => {
        await mount('runsOnCpp');
        expect((await screen.findAllByText(/gaiacpp/)).length).toBeGreaterThan(0);
        expect(screen.queryByText(/Session not found/)).toBeNull();
    });

    it('runsOnPy says it runs on Full\u2011featured (gaiapy), with no folder error', async () => {
        await mount('runsOnPy');
        expect((await screen.findAllByText(/Runs on Full\u2011featured/)).length).toBeGreaterThan(0);
        expect(screen.queryByText(/Session not found/)).toBeNull();
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('/dev/messages context size scenes', () => {
    it.each(['ctxSizePicker', 'ctxSizeWarn', 'ctxSizeWarnNoSummaries', 'ctxSizeReloading'] as const)('%s: Environment loads its model status with no read errors', async (state) => {
        await mount(state);
        // The model row is Environment's loaded state; the error text can only appear before it.
        expect((await screen.findAllByText(/Gemma 4 E4B/)).length).toBeGreaterThan(0);
        expect(screen.queryByTestId('environment-status-error')).toBeNull();
        expect(screen.queryByText(/Session not found|Couldn.t read the model.s status|no model status/)).toBeNull();
    });

    it.each(['ctxMeasuring', 'ctxNormal', 'ctxEstimated', 'ctxFilling', 'ctxChat', 'ctxNoTurn', 'ctxAgentOld', 'ctxMeasureFailed', 'ctxSizePicker', 'ctxSizeWarn', 'ctxSizeWarnNoSummaries', 'ctxSizeReloading'] as const)('%s: opens with the Context section expanded and as the scroll target once the sheet is laid out', async (state) => {
        useSessionPanelStore.setState({ scrollRequest: null, bodyHeight: 0 });
        await mount(state);
        expect((await screen.findAllByText(/Gemma 4 E4B/)).length).toBeGreaterThan(0);
        expect(useSessionPanelStore.getState().sections.context).toBe(true);
        expect(useSessionPanelStore.getState().scrollRequest).toBeNull();
        await fireEvent(screen.getByTestId('session-panel-body'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 800 } } });
        await waitFor(() => expect(useSessionPanelStore.getState().scrollRequest?.id).toBe('context'));
    });

    it('ctxSizePicker: the Context toggle collapses the open section and a second press expands it again', async () => {
        await mount('ctxSizePicker');
        await screen.findByTestId('ctx-size-select');
        fireEvent.press(screen.getByTestId('panel-section-context-toggle'));
        expect(useSessionPanelStore.getState().sections.context).toBe(false);
        await waitFor(() => expect(screen.queryByTestId('ctx-size-select')).toBeNull());
        fireEvent.press(screen.getByTestId('panel-section-context-toggle'));
        expect(await screen.findByTestId('ctx-size-select')).toBeTruthy();
    });

    it('ctxSizePicker shows the picker with no warning', async () => {
        await mount('ctxSizePicker');
        await screen.findByTestId('ctx-size-select');
        expect(screen.queryByTestId('ctx-size-warning')).toBeNull();
        expect(screen.queryByText(/Session not found/)).toBeNull();
    });

    it('ctxSizeWarn offers Summarize; ctxSizeWarnNoSummaries offers turn on and switch anyway', async () => {
        await mount('ctxSizeWarn');
        await screen.findByTestId('ctx-size-summarize');
        expect(screen.getByTestId('ctx-size-warning')).toBeTruthy();
        await screen.unmount();
        await mount('ctxSizeWarnNoSummaries');
        await screen.findByTestId('ctx-size-turn-on');
        expect(screen.getByTestId('ctx-size-warning')).toBeTruthy();
        expect(screen.getByTestId('ctx-size-switch-anyway')).toBeTruthy();
    });

    it('ctxSizeReloading shows the reload line', async () => {
        await mount('ctxSizeReloading');
        expect(await screen.findByTestId('ctx-size-notice')).toBeTruthy();
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('/dev/messages panel and navigation', () => {
    it('the panel closes when its screen loses focus, and stays open until then', async () => {
        const listeners = new Set<() => void>();
        const navigation = { addListener: (type: string, fn: () => void) => (type === 'blur' && listeners.add(fn), () => listeners.delete(fn)) };
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <UIProvider>
                    <NavigationContext.Provider value={navigation as never}>
                        <SessionPanelGallery state="ctxSizePicker" />
                    </NavigationContext.Provider>
                </UIProvider>
            </SafeAreaProvider>,
        );
        await screen.findByTestId('ctx-size-select');
        await act(async () => undefined);
        const openSheets = () => Object.values(sheetStore.getState().entries).filter((e) => e.open).length;
        expect(openSheets()).toBe(1);
        await act(async () => listeners.forEach((fn) => fn()));
        expect(openSheets()).toBe(0);
    });
});
