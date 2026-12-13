// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider, useAppearance, useTheme } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { ResourceStrip } from './ResourceStrip';
import { useResourceChoices } from './resourceChoices';
import { RESOURCE_SCENES, resourceSceneClient, sceneChoices } from './resourceScenes';

const t = translator('en');
// A sheet that is open or closing hides the screen under it from queries.
const SHEET_OPEN = { includeHiddenElements: true };

async function mount(name: string, onClose = jest.fn()) {
    const scene = RESOURCE_SCENES[name]!;
    useAppearance.setState({ showResources: true });
    useResourceChoices.setState(sceneChoices(scene));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={resourceSceneClient(scene)}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<ResourceStrip sessionId="chat-1" onClose={onClose} initial={scene.initial} />, { wrapper: wrap });
    return onClose;
}

afterEach(() => act(() => sheetStore.reset()));

// The web test renderer can't mount react-native-web's DOM, so the sheets only run on the native presets.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('resource strip', () => {
    it('shows the PC and model tiles, and a missing reading as Unavailable, never null', async () => {
        await mount('no-gpu-power');
        expect(await screen.findByText(t('resources.speed'))).toBeTruthy();
        expect(screen.getByText(t('resources.cpu'))).toBeTruthy();
        expect(screen.getAllByText(new RegExp(t('resources.unavailable'))).length).toBeGreaterThan(0);
        expect(screen.queryByText(/null|undefined/)).toBeNull();
    });

    it('opens a tile tip on a tap, hides the stat, and takes it back with Undo', async () => {
        await mount('all');
        await fireEvent.press(await screen.findByTestId('resource-tile-gpu0'));
        await fireEvent.press(await screen.findByTestId('resource-tip-hide'));
        expect(screen.queryByTestId('resource-tile-gpu0', SHEET_OPEN)).toBeNull();
        expect(screen.getByText(t('resources.tileHidden', { label: t('resources.gpu') }), SHEET_OPEN)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('resources-undo', SHEET_OPEN));
        expect(screen.getByTestId('resource-tile-gpu0', SHEET_OPEN)).toBeTruthy();
    });

    it('keeps a stat off from the chooser, and Back to automatic brings it back', async () => {
        await mount('chooser');
        await screen.findByTestId('resource-tile-cpu', SHEET_OPEN);
        expect(screen.queryByTestId('resource-tile-eth0', SHEET_OPEN)).toBeNull();
        await fireEvent.press(screen.getByTestId('resource-choice-network'));
        expect(useResourceChoices.getState().off).not.toContain('network');
        await fireEvent.press(screen.getByTestId('resource-choice-network'));
        expect(useResourceChoices.getState().off).toContain('network');
        await fireEvent.press(screen.getByTestId('resource-choice-reset'));
        expect(useResourceChoices.getState().off).toEqual([]);
    });

    it('shows the first-use hint once, and Turn off closes the strip', async () => {
        const onClose = await mount('hint');
        await fireEvent.press(await screen.findByTestId('resources-turn-off'));
        expect(onClose).toHaveBeenCalled();
        expect(screen.queryByTestId('resources-hint')).toBeNull();
        expect(useResourceChoices.getState().hintSeen).toBe(true);
    });
});

describeNative('resource strip while the PC reading is retried', () => {
    it('shows one quiet line in the muted tone, with the sentence as its label', async () => {
        const { createFakeClient } = jest.requireActual('@/api/fake');
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={createFakeClient({})}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>{children}</ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
        useResourceChoices.setState(sceneChoices(RESOURCE_SCENES.all!));
        let muted = '';
        const Probe = () => {
            muted = useTheme().colors.textMuted;
            return null;
        };
        await render(
            <>
                <Probe />
                <ResourceStrip sessionId="chat-1" onClose={jest.fn()} />
            </>,
            { wrapper: wrap },
        );
        const line = await screen.findByText(t('resources.error'));
        expect(line.props.numberOfLines).toBe(1);
        expect(line.props.accessibilityLabel).toBe(t('resources.error'));
        expect(StyleSheet.flatten(line.props.style).color).toBe(muted);
    });
});
