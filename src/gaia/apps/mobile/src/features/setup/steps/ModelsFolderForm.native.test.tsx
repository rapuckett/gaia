// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider, useSetupPlan, useSetupStatus } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { COMMON, SETUP_SCENES } from '../devScenes';
import { SetupFooterBar, SetupFooterProvider } from '../SetupFooter';
import type { SetupStepContext } from '../SetupScreen';
import { SETUP_STEPS } from '.';
import { SeedModelsFolder } from './ModelsFolderForm';

jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { replace: jest.fn() } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const FOLDER = '/Users/Shared/GAIA demo/huggingface/hub';

function Step() {
    const run = useSetupStatus().data ?? null;
    const plan = useSetupPlan().data;
    const Body = SETUP_STEPS.check!;
    const ctx: SetupStepContext = { stage: 'check', run, plan, locked: false, again: false, goTo: () => undefined, startedRun: () => undefined, finish: () => undefined };
    return <Body ctx={ctx} />;
}

let queryClient: QueryClient;

async function mount(scene: string, patch: FakeClientData = {}) {
    const found = SETUP_SCENES[scene]!;
    const client = createFakeClient({ ...COMMON, ...found.data, ...patch });
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<SetupFooterProvider><SeedModelsFolder.Provider value={found.modelsFolder ?? null}><Step /></SeedModelsFolder.Provider><SetupFooterBar /></SetupFooterProvider>, { wrapper: wrap });
    return client;
}

describeNative('Setup: use models already on the PC', () => {
    afterEach(async () => {
        await act(() => sheetStore.reset());
        queryClient.clear();
    });

    it('takes a typed folder, sends it to the PC, and then says where GAIA keeps its models', async () => {
        const client = await mount('check/models-folder');
        expect(await screen.findByText('Use models already on your PC')).toBeTruthy();
        expect(screen.queryByTestId('check-models-folder-pc-only')).toBeNull();
        await fireEvent.press(screen.getByTestId('models-folder-use'));
        expect(await screen.findByText(translator('en')('formNeed.folderPath'))).toBeTruthy();
        expect(client.modelsFolderChoices).toEqual([]);

        await fireEvent.changeText(screen.getByTestId('models-folder-path'), `  ${FOLDER} `);
        await fireEvent.press(screen.getByTestId('models-folder-use'));
        expect(await screen.findByText('GAIA keeps its models in')).toBeTruthy();
        expect(client.modelsFolderChoices).toEqual([FOLDER]);
        expect(screen.getByText(new RegExp(FOLDER))).toBeTruthy();
    });

    it('goes back to the usual folder', async () => {
        const client = await mount('check/models-folder-custom');
        await fireEvent.press(await screen.findByTestId('models-folder-reset'));
        expect(await screen.findByTestId('models-folder-path')).toBeTruthy();
        expect(client.modelsFolderChoices).toEqual([null]);
    });

    it("says it didn't work, with the PC's reason under it, and keeps the path", async () => {
        await mount('check/models-folder-invalid');
        expect(await screen.findByTestId('models-folder-error')).toHaveTextContent(/That didn’t work\. The details are below\./);
        expect(screen.getByText(/No Lemonade models are in \/Users\/Shared\/GAIA demo\/Downloads/)).toBeTruthy();
        expect(screen.getByTestId('models-folder-path').props.value).toBe('/Users/Shared/GAIA demo/Downloads');
    });

    it('shows "Change this on the PC" only once the PC refuses this phone', async () => {
        await mount('check/models-folder', { modelsFolderError: new GaiaApiError(403, 'Choose the models folder on the PC running GAIA.') });
        await fireEvent.changeText(await screen.findByTestId('models-folder-path'), FOLDER);
        expect(screen.queryByTestId('check-models-folder-pc-only')).toBeNull();
        await fireEvent.press(screen.getByTestId('models-folder-use'));
        expect(await screen.findByTestId('check-models-folder-pc-only')).toBeTruthy();
        expect(screen.queryByTestId('models-folder-path')).toBeNull();
    });
});
