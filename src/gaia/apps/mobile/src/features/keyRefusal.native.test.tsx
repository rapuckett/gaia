// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { translator } from '@webui/i18n/translator';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useLocaleStore } from '@/state/locale';
import { Notice, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { AddCloudProvider, SeedAddProvider } from './settings/panes/model/AddCloudProvider';
import { CloudPrices } from './settings/panes/model/CloudPrices';
import { ProviderKey } from './settings/panes/model/ProviderKey';
import type { SetupStepContext } from './setup/SetupScreen';
import { KeyScreen } from './setup/steps/KeyScreen';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

function shell(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return function Shell({ children }: { children: ReactNode }) {
        return (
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
    };
}


const FAKE_KEY = 'sk-test-not-a-real-key';
const provider = { id: 'fireworks', name: 'Fireworks AI', remote: true, privacy_notice: '', configured: false, blocked: false };
const refused = new GaiaApiError(422, 'Fireworks AI rejected the key. Check it and try again.');
const unlisted = new GaiaApiError(422, 'Fireworks AI did not accept that key (no models were discovered). Check the key and try again.');
const isolated = (name: string) => new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const german = translator('de');
const rejectedInGerman = () => screen.findByText(isolated(german('request.keyRejected', { name: 'Fireworks AI' })));

const boxColor = (testID: string) => {
    const style = screen.getByTestId(testID).props.style as { backgroundColor: string };
    return style.backgroundColor;
};

const logged: jest.SpyInstance[] = [];
beforeEach(() => {
    useLocaleStore.setState({ locale: 'de' });
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) logged.push(jest.spyOn(console, level));
});
afterEach(() => {
    useLocaleStore.setState({ locale: null });
    for (const spy of logged.splice(0)) {
        expect(JSON.stringify(spy.mock.calls)).not.toContain(FAKE_KEY);
        spy.mockRestore();
    }
});

const withAmber = (node: ReactNode) => (
    <>
        {node}
        <Notice tone="warning" message="amber" testID="amber" />
    </>
);

describeNative('a key the provider refuses', () => {
    it('Settings › Model: says so in the person’s language, in amber', async () => {
        const client = createFakeClient({ providers: { providers: [provider], lemonade_error: null } });
        jest.spyOn(client, 'connectProvider').mockRejectedValue(refused);
        await render(withAmber(<ProviderKey provider={provider} connected={false} />), { wrapper: shell(client) });
        await fireEvent.changeText(screen.getByTestId('provider-key-field'), FAKE_KEY);
        await fireEvent.press(screen.getByTestId('provider-key-connect'));
        expect(await rejectedInGerman()).toBeTruthy();
        expect(screen.queryByText(/rejected the key/)).toBeNull();
        expect(boxColor('provider-key-outcome')).toBe(boxColor('amber'));
    });

    it('Add provider: says so in the person’s language, in amber', async () => {
        const client = createFakeClient({ providers: { providers: [], lemonade_error: null } });
        jest.spyOn(client, 'addProvider').mockRejectedValue(unlisted);
        await render(
            withAmber(
                <SeedAddProvider.Provider value={{ choice: 'other', name: 'Fireworks AI', baseUrl: 'https://api.example.com/v1' }}>
                    <AddCloudProvider taken={[]} onAdded={jest.fn()} />
                </SeedAddProvider.Provider>,
            ),
            { wrapper: shell(client) },
        );
        await fireEvent.changeText(screen.getByTestId('add-provider-key'), FAKE_KEY);
        await fireEvent.press(screen.getByTestId('add-provider-connect'));
        expect(await screen.findByText(isolated(german('request.keyRefused', { name: 'Fireworks AI' })))).toBeTruthy();
        expect(screen.queryByText(/did not accept that key/)).toBeNull();
        expect(boxColor('add-provider-error')).toBe(boxColor('amber'));
    });

    it('Setup: says so in the person’s language, in amber', async () => {
        const client = createFakeClient({ providers: { providers: [provider], lemonade_error: null }, lemonadeTarget: { source: 'gaia', offer: false } as never });
        jest.spyOn(client, 'connectProvider').mockRejectedValue(refused);
        const ctx = { locked: false, startedRun: jest.fn() } as unknown as SetupStepContext;
        await render(withAmber(<KeyScreen ctx={ctx} close={jest.fn()} />), { wrapper: shell(client) });
        await fireEvent.changeText(screen.getByTestId('key-field'), FAKE_KEY);
        await fireEvent.press(screen.getByLabelText(german('setup.key.connect')));
        expect(await rejectedInGerman()).toBeTruthy();
        expect(boxColor('key-refused')).toBe(boxColor('amber'));
    });
});

describeNative('the price list’s source line', () => {
    it('is worded in the person’s language, with the date checked', async () => {
        const client = createFakeClient({
            cloudPrices: { fireworks: { provider: 'fireworks', source: 'Fireworks list prices, checked 2026-12-01', note: null, models: [{ model: 'fireworks.kimi', name: 'Kimi', rank: 1, note: null, price: null }] } as never },
        });
        await render(<CloudPrices provider="fireworks" />, { wrapper: shell(client) });
        expect(await screen.findByText(/^Listenpreis von Fireworks, geprüft am .*2026/)).toBeTruthy();
        expect(screen.queryByText(/list prices, checked/)).toBeNull();
    });
});
