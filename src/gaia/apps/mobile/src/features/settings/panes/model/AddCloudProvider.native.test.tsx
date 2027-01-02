// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { AddProviderRequest, GaiaClient } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { AddCloudProvider, SeedAddProvider } from './AddCloudProvider';

// The web project's renderer can't mount react-native-web's DOM or the sheet host.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const FAKE_KEY = 'sk-test-not-a-real-key';
const CONSOLE = ['log', 'info', 'warn', 'error', 'debug'] as const;

type Node = { props?: Record<string, unknown>; children?: (Node | string)[] | null } | string | null;

/** Every string a person or screen reader gets: text, labels, hints and placeholders, never a field's typed value. */
function shownStrings(node: Node | Node[], out: string[] = []): string[] {
    if (node == null) return out;
    if (Array.isArray(node)) {
        node.forEach((n) => shownStrings(n, out));
        return out;
    }
    if (typeof node === 'string') {
        out.push(node);
        return out;
    }
    for (const prop of ['accessibilityLabel', 'accessibilityHint', 'aria-label', 'placeholder', 'title']) {
        const v = node.props?.[prop];
        if (typeof v === 'string') out.push(v);
    }
    shownStrings(node.children ?? [], out);
    return out;
}

function setup(addProvider: GaiaClient['addProvider']) {
    const fake = createFakeClient({ providers: { providers: [], lemonade_error: null } });
    const client: GaiaClient = { ...fake, addProvider };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SeedAddProvider.Provider value={{ choice: 'other' }}>
                            <SheetHost>{children}</SheetHost>
                        </SeedAddProvider.Provider>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    return { queryClient, wrap };
}

async function fillAndSubmit() {
    await fireEvent.changeText(screen.getByTestId('add-provider-name'), 'Example AI');
    await fireEvent.changeText(screen.getByTestId('add-provider-url'), 'https://api.example.com/v1');
    await fireEvent.changeText(screen.getByTestId('add-provider-key'), FAKE_KEY);
    await fireEvent.press(screen.getByTestId('add-provider-connect'));
}

describeNative('Add a cloud provider', () => {
    const spies: jest.SpyInstance[] = [];
    beforeEach(() => {
        for (const level of CONSOLE) spies.push(jest.spyOn(console, level));
    });
    afterEach(async () => {
        await act(() => sheetStore.reset());
        // No console call, of any level, ever carried the key.
        for (const spy of spies.splice(0)) {
            expect(JSON.stringify(spy.mock.calls)).not.toContain(FAKE_KEY);
            spy.mockRestore();
        }
    });

    it('Connect with every field empty marks each one, sends nothing, and typing clears its line', async () => {
        const addProvider = jest.fn();
        const { queryClient, wrap } = setup(addProvider);
        await render(<AddCloudProvider taken={[]} onAdded={jest.fn()} />, { wrapper: wrap });
        expect(screen.getByTestId('add-provider-connect')).toBeEnabled();
        await fireEvent.press(screen.getByTestId('add-provider-connect'));
        expect(await screen.findByText(translator('en')('formNeed.providerName'))).toBeTruthy();
        expect(screen.getByText(/^Type the provider.s API address, like /)).toBeTruthy();
        expect(screen.getByText(translator('en')('formNeed.apiKeyAny'))).toBeTruthy();
        expect(addProvider).not.toHaveBeenCalled();
        await fireEvent.changeText(screen.getByTestId('add-provider-name'), 'Example AI');
        expect(screen.queryByText(translator('en')('formNeed.providerName'))).toBeNull();
        queryClient.clear();
    });

    it('says where a key Lemonade already has can be used, and a blank key still sends nothing', async () => {
        const addProvider = jest.fn();
        const { queryClient, wrap } = setup(addProvider);
        await render(<AddCloudProvider taken={[]} onAdded={jest.fn()} />, { wrapper: wrap });
        expect(screen.getByText('To use a key Lemonade already has, add the provider on your PC.')).toBeTruthy();
        await fireEvent.changeText(screen.getByTestId('add-provider-name'), 'Example AI');
        await fireEvent.changeText(screen.getByTestId('add-provider-url'), 'https://api.example.com/v1');
        await fireEvent.press(screen.getByTestId('add-provider-connect'));
        expect(await screen.findByText(translator('en')('formNeed.apiKeyAny'))).toBeTruthy();
        expect(addProvider).not.toHaveBeenCalled();
        queryClient.clear();
    });

    it('sends the typed key only in the request body, and it is nowhere on screen, in a label or in a cache after', async () => {
        const bodies: AddProviderRequest[] = [];
        const onAdded = jest.fn();
        const { queryClient, wrap } = setup(async (body) => {
            bodies.push(body);
            return { id: 'example-ai', name: 'Example AI', remembered: true };
        });
        const r = await render(<AddCloudProvider taken={[]} onAdded={onAdded} />, { wrapper: wrap });

        const field = screen.getByTestId('add-provider-key');
        expect(field.props).toMatchObject({ secureTextEntry: true, autoCorrect: false, autoComplete: 'off', textContentType: 'none', importantForAutofill: 'no' });
        await fireEvent.changeText(field, FAKE_KEY);
        // While typed, only the masked field holds it: no text, label, hint or placeholder.
        expect(shownStrings(r.toJSON() as Node).join('\n')).not.toContain(FAKE_KEY);

        await fillAndSubmit();
        await screen.findByTestId('add-provider-key');
        await act(async () => {});

        expect(bodies).toEqual([{ name: 'Example AI', base_url: 'https://api.example.com/v1', api_key: FAKE_KEY }]);
        expect(onAdded).toHaveBeenCalledWith('example-ai', 'Example AI');
        // Cleared once added: the field, the whole tree and every query and mutation cache are free of it.
        expect(screen.getByTestId('add-provider-key').props.value).toBe('');
        expect(JSON.stringify([
            r.toJSON(),
            queryClient.getQueryCache().getAll().map((q) => q.state),
            queryClient.getMutationCache().getAll().map((m) => m.state),
        ])).not.toContain(FAKE_KEY);
        queryClient.clear();
    });

    it("shows the PC's error with the key masked, and drops an error that quotes part of it", async () => {
        const answers = [
            new GaiaApiError(422, `Example AI rejected the key ${FAKE_KEY}: 401 Unauthorized.`),
            new GaiaApiError(422, `Incorrect API key provided: ${FAKE_KEY.slice(0, 10)}****-key.`),
        ];
        const { queryClient, wrap } = setup(() => Promise.reject(answers.shift()));
        const r = await render(<AddCloudProvider taken={[]} onAdded={jest.fn()} />, { wrapper: wrap });

        await fillAndSubmit();
        await screen.findByTestId('add-provider-error');
        expect(screen.getByText('Example AI rejected the key ••••: 401 Unauthorized.')).toBeTruthy();
        expect(shownStrings(r.toJSON() as Node).join('\n')).not.toContain(FAKE_KEY);

        await fireEvent.press(screen.getByTestId('add-provider-connect'));
        await screen.findByTestId('add-provider-error');
        await act(async () => {});
        const shown = shownStrings(r.toJSON() as Node).join('\n');
        expect(shown).toContain('That didn’t work. The details are below.');
        expect(shown).not.toContain('Incorrect API key');
        expect(shown).not.toContain(FAKE_KEY.slice(0, 10));
        queryClient.clear();
    });

    it('gives way to "Change this on the PC" when the PC refuses this phone, and clears the key', async () => {
        const { queryClient, wrap } = setup(() => Promise.reject(new GaiaApiError(403, 'Add providers on the PC running GAIA.')));
        const r = await render(<AddCloudProvider taken={[]} onAdded={jest.fn()} />, { wrapper: wrap });

        await fillAndSubmit();
        await screen.findByTestId('add-provider-pc-only');
        expect(screen.queryByTestId('add-provider-key')).toBeNull();
        expect(JSON.stringify(r.toJSON())).not.toContain(FAKE_KEY);
        queryClient.clear();
    });

    it('offers only presets not yet added, and sends a preset by its own name and address', async () => {
        const bodies: AddProviderRequest[] = [];
        const { queryClient, wrap } = setup(async (body) => {
            bodies.push(body);
            return { id: 'venice', name: 'Venice', remembered: true };
        });
        // Wrapped in the seed for Other, so this one renders its own default: Venice, first of the presets.
        await render(
            <SeedAddProvider.Provider value={null}>
                <AddCloudProvider taken={[]} onAdded={jest.fn()} />
            </SeedAddProvider.Provider>,
            { wrapper: wrap },
        );
        expect(screen.getByTestId('add-provider-address')).toHaveTextContent(/api\.venice\.ai\/api\/v1/);
        expect(screen.queryByTestId('add-provider-name')).toBeNull();
        await fireEvent.changeText(screen.getByTestId('add-provider-key'), FAKE_KEY);
        await fireEvent.press(screen.getByTestId('add-provider-connect'));
        await act(async () => {});
        expect(bodies).toEqual([{ name: 'Venice', base_url: 'https://api.venice.ai/api/v1', api_key: FAKE_KEY }]);
        queryClient.clear();
    });
});
