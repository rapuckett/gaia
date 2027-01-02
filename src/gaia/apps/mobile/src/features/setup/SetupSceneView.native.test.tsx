// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { colors } from '@/ui/tokens/generated';
import { contentWidth } from '@/ui/tokens/space';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { SETUP_SCENES } from './devScenes';
import { useKeyAccepted } from './keyAccepted';
import { SetupSceneView } from './SetupSceneView';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
// The real provider waits on font files the test environment doesn't have.
jest.mock('@/ui', () => {
    const actual = jest.requireActual('@/ui');
    const { createElement } = jest.requireActual('react');
    return { ...actual, UIProvider: ({ children }: { children: unknown }) => createElement(actual.ThemeProvider, null, createElement(actual.SheetScope, null, children)) };
});

// Each new scene key and a line only its state shows (English, from the web UI's catalog).
const NEW_SCENES: Record<string, string> = {
    'chip/failed': 'A download failed',
    'chip/moving': 'Downloading 2 of 2 · 36%',
    'confirm/low-disk': 'Change models',
    'confirm/no-fit-many': 'Download them anyway?',
    'confirm/no-fit-one': 'Download it anyway?',
    'confirm/no-fit-tight': 'Use it anyway',
    'confirm/server-low-disk': 'Download anyway',
    'confirm/server-no-fit': 'Use it anyway',
    'check/found': 'Use models already on your PC',
    'check/models-folder': 'Use this folder',
    'check/models-folder-custom': 'Go back to the usual folder',
    'check/models-folder-invalid': 'No Lemonade models are in /Users/Shared/GAIA demo/Downloads',
    'check/found-remote': 'What setup found',
    'models/found': 'On this PC, checked during setup',
    'models/remote': 'Your model server already has image models',
    'plan/remote': 'Run Qwen3.6 27B on your model server',
    'models/agent-compare': 'downloads first in the Download step',
    'plan/agent-failed': "didn't download.",
    'plan/agent-interrupted': 'stopped because GAIA restarted',
    'download/finish': 'Finish setup',
    'download/finish-cancelled': 'Finish setup',
    'download/row-actions': 'Skip this model',
    'download/optional-added': 'Added',
    'download/key-accepted': 'Key accepted. Answers will come from kimi-k2.',
    'download/lost': 'Lost contact with GAIA',
    'download/verify-failed': 'Retry deletes it and downloads it again.',
    'models/tight': 'Leaves your other apps little memory',
    'plan/tight': 'Leaves your other apps little memory',
    'gate/again': 'Back to GAIA',
    'gate/check': 'Step 1 of 5',
    'gate/check-running': 'Step 1 of 5',
    'gate/download': 'Step 3 of 5',
    'gate/interrupted': 'Setup stopped when GAIA restarted',
    'gate/locked': 'Setup is running. To change this, cancel it or wait until it finishes.',
    'gate/resume': 'Last time’s download didn’t finish.',
};

const wrap = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        {children}
    </SafeAreaProvider>
);

const FILLS: unknown[] = [colors.light.actionFill, colors.dark.actionFill];
const isFilled = (button: ReturnType<typeof screen.getByTestId>) => button.queryAll((n) => FILLS.includes(StyleSheet.flatten(n.props.style as ViewStyle)?.backgroundColor)).length > 0;

// react-native-web’s DOM can't be mounted by the component test renderer.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('setup gallery scenes', () => {
    // The sheet store is global: a sheet left open by one scene would queue the next scene's behind it.
    beforeEach(() => sheetStore.reset());

    it.each(Object.entries(NEW_SCENES))('%s shows its state', async (key, text) => {
        const found = SETUP_SCENES[key];
        expect(found).toBeDefined();
        await render(<SetupSceneView found={found!} />, { wrapper: wrap });
        expect((await screen.findAllByText(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), undefined, { timeout: 4000 })).length).toBeGreaterThan(0);
    });

    it.each([
        ['confirm/low-disk', true],
        ['confirm/server-low-disk', true],
        ['confirm/server-no-fit', false],
        ['confirm/no-fit-one', false],
    ])('%s makes Change models the filled button: %s', async (key, safe) => {
        await render(<SetupSceneView found={SETUP_SCENES[key]!} />, { wrapper: wrap });
        const [yes, no] = [await screen.findByTestId('confirm-ok', undefined, { timeout: 4000 }), screen.getByTestId('confirm-cancel')];
        expect([isFilled(yes), isFilled(no)]).toEqual([!safe, safe]);
    });

    it('leaves the key-accepted flag as it found it once the scene closes', async () => {
        const view = await render(<SetupSceneView found={SETUP_SCENES['download/key-accepted']!} />, { wrapper: wrap });
        await screen.findAllByText(/Key accepted/);
        expect(useKeyAccepted.getState().accepted).toBe(true);
        await view.unmount();
        expect(useKeyAccepted.getState().accepted).toBe(false);
    });

    it('offers the language on the first step', async () => {
        await render(<SetupSceneView found={SETUP_SCENES['gate/check']!} />, { wrapper: wrap });
        await screen.findByText(/Step 1 of 5/);
        expect(screen.getByText('Language')).toBeTruthy();
    });

    it('leaves the language to Settings after the first step', async () => {
        await render(<SetupSceneView found={SETUP_SCENES['gate/download']!} />, { wrapper: wrap });
        await screen.findAllByText(/Step 3 of 5/);
        expect(screen.queryByText('Language')).toBeNull();
    });

    it('lays a step out in the flow column', async () => {
        await render(<SetupSceneView found={SETUP_SCENES['gate/check']!} />, { wrapper: wrap });
        expect(screen.getByTestId('screen-content').props.dataSet).toEqual({ contentWidth: String(contentWidth.flow) });
    });

    it('never updates a mounted step while another scene renders', async () => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            const view = await render(<SetupSceneView key="a" found={SETUP_SCENES['plan/remote']!} />, { wrapper: wrap });
            await screen.findAllByText(/Run Qwen3.6 27B on your model server/);
            // The gallery switches scenes by key: the new scene renders while the old plan step is still mounted.
            await view.rerender(<SetupSceneView key="b" found={SETUP_SCENES['plan/tight']!} />);
            await screen.findAllByText(/Run Qwen3.6 35B A3B/, undefined, { timeout: 4000 });
            expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('Cannot update a component'))).toEqual([]);
        } finally {
            errors.mockRestore();
        }
    });
});
