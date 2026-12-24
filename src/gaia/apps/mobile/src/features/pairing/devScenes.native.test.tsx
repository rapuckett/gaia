// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';

import { PAIRING_SCENES, PairingSceneView } from './devScenes';
import { setPairingService } from './registry';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useNavigation: () => ({ openDrawer: jest.fn(), goBack: jest.fn(), canGoBack: () => false }),
    useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));

// The web project's renderer can't mount react-native-web's DOM.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const METRICS = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

const t = translator('en');
const EXPECTED: Record<string, string> = {
    'route-home': t('mobileApp.pairing.route.home'),
    'route-tailnet': t('mobileApp.pairing.route.tailnet'),
    'route-tailnet-long-name': t('mobileApp.pairing.route.tailnet'),
    'two-pcs-same-host': t('mobileApp.pairing.pcs.use'),
    'unreachable-away': t('mobileApp.pairing.unreachable.away'),
    'changes-loading': t('mobileApp.devices.changesTitle'),
    'changes-empty': t('settings.devices.changesNone'),
    'changes-few': t('settings.devices.change.localOnlyOff'),
    'changes-many': t('settings.devices.changesShowAll'),
    'changes-all': t('settings.devices.changesShowAll'),
    'changes-wave1': t('settings.devices.change.pairingClosed'),
    'changes-wave6': t('settings.devices.change.permissionsDefaultAsk'),
    'changes-error': 'The PC could not read its audit log.',
    'changes-unknown-kind': 'cameraEnabled',
    'local-network-explainer': t('mobileApp.localNetwork.next'),
    'local-network-denied': t('mobileApp.localNetwork.openSettings'),
    'code-wrong': t('mobileApp.pairing.invite.unreadable'),
    'code-expired': t('mobileApp.pairing.invite.expired'),
    'pair-again-checking': t('mobileApp.pairing.again.busy'),
    'pair-again-unreachable': t('mobileApp.pairing.again.unreachable', { pc: 'Studio PC' }),
    'pair-again-forgotten': t('mobileApp.pairing.again.forgottenTitle', { pc: 'Studio PC' }),
    'pair-again-other-device': t('mobileApp.pairing.again.otherDevice.title', { pc: 'Studio PC' }),
    'no-pc-home': t.bare('composer.placeholder'),
    'no-pc-needs-pc': t('mobileApp.noPc.needs'),
    'no-pc-sent': t('mobileApp.noPc.send'),
    'try-demo-welcome': t('mobileApp.demo.try'),
    'try-demo-how': t('mobileApp.demo.tryHint'),
};

const hidden = { includeHiddenElements: true };
// The start screen's field shows its text as a placeholder.
const count = (name: string) =>
    (name === 'no-pc-home'
        ? screen.queryAllByPlaceholderText(EXPECTED[name]!, hidden)
        : screen.queryAllByText(EXPECTED[name]!, hidden)
    ).length;

// The paired PC, its changes and the rows each arrive on their own timers, which act() doesn't wait for.
async function until(what: string, done: () => boolean) {
    for (let i = 0; i < 400 && !done(); i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    if (!done()) throw new Error(`The scene never got to: ${what}`);
}

describeNative('pairing dev scenes', () => {
    afterEach(() => setPairingService(null));
    it.each(Object.keys(PAIRING_SCENES))('renders %s', async (name) => {
        await render(
            <SafeAreaProvider initialMetrics={METRICS}>
                <PairingSceneView scene={PAIRING_SCENES[name]} />
            </SafeAreaProvider>,
        );
        await until(`showing "${EXPECTED[name]}"`, () => count(name) > 0);
        expect(count(name)).toBeGreaterThan(0);
        if (name.startsWith('no-pc-')) expect(screen.queryByText(t('mobileApp.noPc.title'), hidden)).toBeNull();
    });

    it.each(['try-demo-welcome', 'pair-again-forgotten'])('seeds %s without updating the app while it renders', async (name) => {
        const errors = jest.spyOn(console, 'error');
        // Stands in for RootLayout and the gate: already mounted, reading the store the scene writes.
        const Watcher = () => <Text>{useConnectionStore((s) => `${s.connection?.baseUrl ?? ''}-${s.forgottenPc?.id ?? ''}`)}</Text>;
        const app = (scene: boolean) => (
            <SafeAreaProvider initialMetrics={METRICS}>
                <Watcher />
                {scene ? <PairingSceneView scene={PAIRING_SCENES[name]} /> : null}
            </SafeAreaProvider>
        );
        await render(app(false));
        await screen.rerender(app(true));
        await until(`showing "${EXPECTED[name]}"`, () => count(name) > 0);
        expect(errors.mock.calls.filter(([message]) => String(message).includes('Cannot update a component'))).toEqual([]);
        errors.mockRestore();
    });
});
