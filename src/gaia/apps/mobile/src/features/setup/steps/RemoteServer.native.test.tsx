// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider, useSetupPlan, useSetupStatus } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { COMMON } from '../devScenes';
import { SETUP_SCENES_B } from '../devScenesB';
import { SetupFooterBar, SetupFooterProvider } from '../SetupFooter';
import type { SetupStepContext } from '../SetupScreen';
import * as setupScroll from '../setupScroll';
import { SETUP_STEPS } from '.';
import { SeedOtherServer } from './OtherServerForm';

jest.mock('expo-router', () => ({ useIsFocused: () => true, router: { replace: jest.fn() } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
// Typed into the fields only; never a real key.
const TYPED = 'typed-in-test';

function Step({ stage }: { stage: keyof typeof SETUP_STEPS }) {
    const run = useSetupStatus().data ?? null;
    const plan = useSetupPlan().data;
    const Body = SETUP_STEPS[stage]!;
    const ctx: SetupStepContext = { stage, run, plan, locked: false, again: false, goTo: () => undefined, startedRun: () => undefined, finish: () => undefined };
    return <Body ctx={ctx} />;
}

let queryClient: QueryClient;

async function mount(scene: string, patch: FakeClientData = {}, seeded = false) {
    const found = SETUP_SCENES_B[scene]!;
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
    await render(<SetupFooterProvider><SeedOtherServer.Provider value={seeded ? (found.otherServer ?? null) : null}><Step stage={found.stage} /></SeedOtherServer.Provider><SetupFooterBar /></SetupFooterProvider>, { wrapper: wrap });
    return client;
}

describeNative('Setup: a model server on another PC (FR-PLAN-11)', () => {
    afterEach(async () => {
        await act(() => sheetStore.reset());
        queryClient.clear();
    });

    it('offers the form while GAIA’s own server is still getting ready, and sends the PC’s body only from the sheet', async () => {
        const client = await mount('check/other-server');
        await fireEvent.press(await screen.findByTestId('other-server-toggle'));
        expect(screen.getByText(t('setup.offer.otherServerNote'))).toBeTruthy();
        // Empty, Connect still answers: it says what to type and opens no sheet.
        expect(screen.getByTestId('other-server-connect')).toBeEnabled();
        const reveal = jest.spyOn(setupScroll, 'scrollNodeToTop');
        await fireEvent.press(screen.getByTestId('other-server-connect'));
        // The line under the field is scrolled above the keyboard, and its example is the placeholder's address.
        const example = t.bare('setup.offer.addressExample');
        expect(example).toMatch(/:13305$/);
        expect(screen.getByTestId('other-server-url').props.placeholder).toBe(example);
        expect((await screen.findByText(/^Type the model server.s address, like /)).props.children).toContain('13305');
        await waitFor(() => expect(reveal).toHaveBeenCalled());
        reveal.mockRestore();
        expect(screen.queryByTestId('own-server-confirm')).toBeNull();

        await fireEvent.changeText(screen.getByTestId('other-server-url'), 'http://192.168.1.50:8000');
        await fireEvent.changeText(screen.getByTestId('other-server-key'), TYPED);
        expect(screen.getByTestId('other-server-key').props.secureTextEntry).toBe(true);
        await fireEvent.press(screen.getByTestId('other-server-connect'));
        expect(await screen.findByText(t('mobileApp.server.confirm.title'))).toBeTruthy();
        expect(client.targetSets).toEqual([]);

        await fireEvent.press(screen.getByTestId('own-server-confirm'));
        await waitFor(() => expect(client.targetSets).toHaveLength(1));
        expect(client.targetSets[0]).toEqual({ mode: 'external', base_url: 'http://192.168.1.50:8000', api_key: TYPED, confirm: true });
        expect(screen.getByTestId('other-server-key').props.value).toBe('');
        expect(screen.queryByText(TYPED)).toBeNull();
    });

    it('says why a failed server check did not switch, once the sheet is confirmed', async () => {
        await mount('check/other-server-refused', {}, true);
        await fireEvent.press(await screen.findByTestId('own-server-confirm'));
        expect(await screen.findByTestId('advanced-server-probe-failed')).toBeTruthy();
    });

    it('speaks a failed connect once: announced on iOS, one live region on Android', async () => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        announce.mockClear();
        try {
            await mount('check/other-server-refused', {}, true);
            await fireEvent.press(await screen.findByTestId('own-server-confirm'));
            const notice = await screen.findByTestId('advanced-server-probe-failed');
            let liveRegions = 0;
            for (let node = notice as { props: { accessibilityLiveRegion?: string }; parent: unknown } | null; node; node = node.parent as typeof node) {
                if (node.props.accessibilityLiveRegion) liveRegions++;
            }
            expect(liveRegions).toBe(1);
            const spoken = announce.mock.calls.filter(([text]) => text.includes(t('settings.server.notSwitched')));
            expect(spoken).toHaveLength(Platform.OS === 'ios' ? 1 : 0);
        } finally {
            jest.restoreAllMocks();
        }
    });

    it('tells a phone to switch the server on the PC when the PC refuses it', async () => {
        await mount('check/other-server-pc-refused', {}, true);
        await fireEvent.press(await screen.findByTestId('own-server-confirm'));
        expect(await screen.findByTestId('advanced-pc-only')).toBeTruthy();
        expect(screen.queryByTestId('advanced-server-probe-failed')).toBeNull();
    });

    it('asks the Test step for the admin key, never calls the model damaged, and tests again with it', async () => {
        const client = await mount('test/admin-key');
        expect(await screen.findByText(t('setup.test.why.refused'))).toBeTruthy();
        expect(screen.queryByText(t('setup.test.downloadItAgain'))).toBeNull();
        expect(screen.getByTestId('setup-test-admin-key-field').props.secureTextEntry).toBe(true);
        await fireEvent.press(screen.getByTestId('setup-test-admin-key-use'));
        expect(await screen.findByText(t('formNeed.adminKey'))).toBeTruthy();
        expect(client.setupStarts).toHaveLength(0);

        await fireEvent.changeText(screen.getByTestId('setup-test-admin-key-field'), ` ${TYPED} `);
        await fireEvent.press(screen.getByTestId('setup-test-admin-key-use'));
        await waitFor(() => expect(client.setupStarts).toHaveLength(1));
        expect(client.targetSets).toEqual([{ mode: 'external', base_url: 'http://192.168.1.40:13305', api_key: TYPED, confirm: true }]);
        expect(screen.getByTestId('setup-test-admin-key-field').props.value).toBe('');
        expect(screen.queryByText(TYPED)).toBeNull();
    });

    it('says GAIA doesn’t know the server’s address when the PC has none, and sends nothing', async () => {
        const client = await mount('test/admin-key', { lemonadeTarget: { ...COMMON.lemonadeTarget!, mode: 'external', base_url: null, saved_base_url: null } as never });
        await fireEvent.changeText(await screen.findByTestId('setup-test-admin-key-field'), TYPED);
        await fireEvent.press(screen.getByTestId('setup-test-admin-key-use'));
        expect(await screen.findByText(t('setup.fail.noServerUrl'))).toBeTruthy();
        expect(client.targetSets).toEqual([]);
        expect(client.setupStarts).toEqual([]);
    });

    it('takes the admin key on a refused download row and retries it, deleting nothing', async () => {
        const client = await mount('download/admin-key');
        expect(await screen.findByText(/refused GAIA's key/)).toBeTruthy();
        expect(screen.getByTestId('download-admin-key').props.secureTextEntry).toBe(true);
        expect(screen.getByTestId('download-retry')).toBeDisabled();

        await fireEvent.changeText(screen.getByTestId('download-admin-key'), TYPED);
        await fireEvent.press(screen.getByTestId('download-retry'));
        await waitFor(() => expect(client.downloads).toHaveLength(1));
        expect(client.targetSets).toEqual([{ mode: 'external', base_url: 'http://192.168.1.40:13305', api_key: TYPED, confirm: true }]);
        expect(client.removals).toEqual([]);
        expect(screen.queryByText(TYPED)).toBeNull();
    });
});
