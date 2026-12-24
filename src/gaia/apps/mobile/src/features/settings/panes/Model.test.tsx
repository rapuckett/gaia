// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'test-renderer';

import type { ActiveModel, ProviderModel, ProviderSummary, ProviderSummaryList } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data/GaiaClientProvider';
import { usePickLoadStore } from '@/state/pickLoad';

import Model from './Model';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const selects: Record<string, { onChange: (v: string) => void }> = {};
const buttons: Record<string, { onPress: () => void }> = {};
const asked: { title: string; body?: string[] }[] = [];
const roots: ReturnType<typeof createRoot>[] = [];

// A pane left mounted keeps refetching after its switch and re-registers its own Switch model select over the next test's.
afterEach(() => {
    act(() => roots.splice(0).forEach((r) => r.unmount()));
    usePickLoadStore.getState().clear();
    for (const label of Object.keys(selects)) delete selects[label];
    for (const id of Object.keys(buttons)) delete buttons[id];
    asked.length = 0;
});

jest.mock('@/ui', () => {
    const { Text: RNText } = jest.requireActual('react-native');
    const Pass = ({ children }: { children?: unknown }) => children ?? null;
    return {
        Badge: ({ label }: { label: string }) => <RNText>{label}</RNText>,
        Button: (p: { label: string; onPress: () => void; testID?: string }) => {
            if (p.testID) buttons[p.testID] = p;
            return <RNText>{p.label}</RNText>;
        },
        Card: Pass,
        Disclosure: Pass,
        Divider: () => null,
        FirstLine: Pass,
        Ltr: Pass,
        PillTabs: () => null,
        Presence: Pass,
        Notice: ({ message, role }: { message?: string; role?: string }) => <RNText role={role}>{message}</RNText>,
        Row: Pass,
        Select: (p: { label: string; onChange: (v: string) => void }) => {
            selects[p.label] = p;
            return null;
        },
        SettingsGroup: Pass,
        Spinner: () => null,
        Stack: Pass,
        Surface: Pass,
        Swap: Pass,
        Text: RNText,
    };
});
jest.mock('./model/ModelList', () => ({ ModelList: () => null }));
jest.mock('../../setup/sheets/ConfirmSheet', () => ({
    useConfirmSheet: () => ({
        ask: (request: { title: string; body?: string[] }) => {
            asked.push(request);
            return Promise.resolve(true);
        },
        sheet: null,
    }),
}));
jest.mock('./model/AgentChoice', () => {
    const { Text: RNText } = jest.requireActual('react-native');
    return { AgentChoice: () => <RNText>Agent card</RNText> };
});
jest.mock('./model/ProviderKey', () => ({ ProviderKey: () => null }));
jest.mock('./model/CloudSpending', () => ({ CloudSpending: () => null }));
jest.mock('./model/CloudPrices', () => ({ CloudPrices: () => null }));
jest.mock('../targets', () => ({ SettingsAnchor: ({ children }: { children?: unknown }) => children ?? null }));

const local: ProviderSummary = { id: 'local', name: 'Local', remote: false, privacy_notice: 'Runs on this PC. Nothing leaves your machine.', configured: true, blocked: false };
const model = (id: string, display_name: string): ProviderModel => ({
    id,
    display_name,
    context_length: null,
    downloaded: true,
    labels: [],
    rank: null,
    note: null,
    evidence: null,
    available: true,
});
const providers: ProviderSummaryList = { providers: [local], lemonade_error: null };
const active: ActiveModel = { provider: 'local', model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', label: null, remote: false, is_default: true, downloaded: true };

async function render(data: FakeClientData) {
    const client = createFakeClient(data);
    const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
    roots.push(r);
    await act(async () => {
        r.render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <Model />
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
    });
    for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    return JSON.stringify(r.container.toJSON());
}

// react-query hands a settled mutation to the screen on a 0 ms timer, which act() doesn't wait for.
async function tick() {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

async function until(what: string, done: () => boolean) {
    for (let i = 0; i < 50 && !done(); i++) await tick();
    if (!done()) throw new Error(`The Model pane never got to: ${what}`);
}

async function switchTo(failWith?: GaiaApiError) {
    const client = createFakeClient({
        providers,
        activeModel: active,
        providerModels: {
            local: { provider: 'local', models: [model('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B'), model('Qwen3.6-35B-A3B-GGUF', 'Qwen 3.6 35B')] },
        },
        contexts: {},
        selectError: failWith,
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
    roots.push(r);
    await act(async () => {
        r.render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <Model />
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
    });
    await until('the Switch model picker, every read answered', () => !!selects['Switch model'] && queryClient.isFetching() === 0);
    await act(async () => selects['Switch model']!.onChange('Qwen3.6-35B-A3B-GGUF'));
    await until('the switch settled', () => queryClient.isMutating() === 0);
    // The outcome's timer was queued as the switch settled, so it runs before this one.
    await tick();
    return { client, shown: JSON.stringify(r.container.toJSON()) };
}

describe('Model pane switch', () => {
    it('posts the picked model once and confirms it', async () => {
        const { client, shown } = await switchTo();
        expect(client.selected).toEqual(['Qwen3.6-35B-A3B-GGUF']);
        expect(shown).toContain('New messages use \u2066Qwen 3.6 35B\u2069. It is remembered across restarts.');
    });

    it("shows the PC's reason when the switch fails", async () => {
        const { shown } = await switchTo(new GaiaApiError(400, 'Model is not downloaded'));
        expect(shown).toContain('Model is not downloaded');
    });
});

describe('Model pane provider notice', () => {
    const cloud = (privacy_notice: string): ProviderSummaryList => ({
        providers: [local, { id: 'fireworks', name: 'Fireworks AI', remote: true, privacy_notice, configured: false, blocked: false }],
        lemonade_error: null,
    });
    const onFireworks = (list: ProviderSummaryList): FakeClientData => ({
        providers: list,
        activeModel: { ...active, provider: 'fireworks', remote: true },
        providerModels: { fireworks: { provider: 'fireworks', models: [] } },
        contexts: {},
    });

    it('shows a remote provider\'s notice, and none when the PC sends it blank', async () => {
        expect(await render(onFireworks(cloud('Chat history is sent to Fireworks AI.')))).toContain('"role":"note"');
        expect(await render(onFireworks(cloud('  ')))).not.toContain('"role":"note"');
    });
});

describe('Model pane, a provider added on the PC', () => {
    const venice: ProviderSummary = {
        id: 'venice', name: 'Venice', remote: true, custom: true, host: 'api.venice.ai', configured: true, blocked: false,
        privacy_notice: 'Chat history is sent to Venice (api.venice.ai). Usage may incur charges.',
    };
    const data = (p: ProviderSummary): FakeClientData => ({
        providers: { providers: [local, p], lemonade_error: null },
        activeModel: { ...active, provider: 'venice', remote: true },
        providerModels: { venice: { provider: 'venice', models: [] } },
        contexts: {},
    });

    it('shows its notice, the untested line, its host and Remove provider', async () => {
        const shown = await render(data(venice));
        expect(shown).toContain('Chat history is sent to Venice (api.venice.ai)');
        expect(shown).toContain("GAIA hasn't tested this provider");
        expect(shown).toContain('api.venice.ai');
        expect(shown).toContain('Remove provider');
    });

    it('removes it after asking in the PC\'s words, then shows Local saying so', async () => {
        const fake = data(venice);
        const client = createFakeClient(fake);
        const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
        roots.push(r);
        await act(async () => {
            r.render(
                <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
                    <GaiaClientProvider client={client}>
                        <Model />
                    </GaiaClientProvider>
                </QueryClientProvider>,
            );
        });
        await until('Remove provider', () => !!buttons['model-provider-remove']);
        await act(async () => buttons['model-provider-remove']!.onPress());
        await until('the removal', () => JSON.stringify(r.container.toJSON()).includes('Removed'));

        expect(asked).toEqual([{
            title: 'Remove \u2066Venice\u2069?',
            body: ['GAIA forgets its address and key. If a chat uses one of its models, chat goes back to your previous model.'],
            confirmLabel: 'Remove provider',
            cancelLabel: 'Keep',
            danger: true,
        }]);
        expect(client.providerRemovals).toEqual(['venice']);
        const shown = JSON.stringify(r.container.toJSON());
        expect(shown).toContain('Removed \u2066Venice\u2069.');
        expect(shown).not.toContain('api.venice.ai');
    });

    it('shows no untested line or address for a built-in provider', async () => {
        const shown = await render(data({ ...venice, id: 'fireworks', name: 'Fireworks AI', custom: undefined, host: undefined }));
        expect(shown).not.toContain("hasn't tested");
    });
});

describe('Model pane top', () => {
    const cloud: ProviderSummaryList = {
        providers: [local, { id: 'fireworks', name: 'Fireworks AI', remote: true, privacy_notice: '', configured: false, blocked: false }],
        lemonade_error: null,
    };
    const data = (): FakeClientData => ({
        providers: cloud,
        activeModel: { ...active, display_name: 'Gemma' },
        providerModels: {
            local: { provider: 'local', models: [model('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B')] },
            fireworks: { provider: 'fireworks', models: [] },
        },
        contexts: {},
    });

    it("puts Model in use after the Agent card, as the PC's pane does", async () => {
        const shown = await render(data());
        expect(shown.indexOf('Agent card')).toBeGreaterThan(-1);
        expect(shown.indexOf('Model in use')).toBeGreaterThan(shown.indexOf('Agent card'));
    });

    it('names the in-use model by the Local list display name, not the short active name', async () => {
        const shown = await render({ ...data(), providerModels: { ...data().providerModels, local: { provider: 'local', models: [model('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B')] } }, activeModel: { ...active, display_name: 'Gemma', provider: 'fireworks' } });
        expect(shown).toContain('Gemma 4 E4B');
        expect(shown).not.toContain('"Gemma"');
    });
});
