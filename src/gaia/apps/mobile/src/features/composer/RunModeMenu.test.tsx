// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot } from 'test-renderer';

import { translator } from '@webui/i18n/translator';

import type { ActiveModel, ProviderModel, ProviderSummary, RunModesView } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data/GaiaClientProvider';

import { GaiaApiError } from '@/api/errors';
import { translator as appTranslator } from '@/i18n/useT';

import { RunModeMenu, switchAfterFailed, type PhonePlace, type QueuedPick } from './RunModeMenu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/features/settings/openSettings', () => ({ openSettings: jest.fn() }));
let mockEngine = false;
jest.mock('@/features/offline/offlineStore', () => ({ offlineEngineAvailable: () => mockEngine }));
jest.mock('@/features/offline/PhoneModelGroup', () => ({
    PhoneModelGroup: (props: Record<string, unknown>) => jest.requireActual('react').createElement('PhoneModelGroup', { ...props, testID: 'phone-group' }),
}));
jest.mock('@/ui/icons', () => ({ Check: 'Check', ChevronDown: 'ChevronDown', ChevronRight: 'ChevronRight', Cloud: 'Cloud', Cpu: 'Cpu', Download: 'Download', Info: 'Info', KeyRound: 'KeyRound', SlidersHorizontal: 'SlidersHorizontal' }));
jest.mock('@/ui', () => {
    const { createElement: mockElement } = jest.requireActual('react');
    const host = (type: string) => (props: Record<string, unknown>) => mockElement(type, props, props.children as ReactNode);
    return {
        Badge: host('Badge'),
        Button: host('Button'),
        Divider: () => null,
        FirstLine: host('FirstLine'),
        Icon: host('Icon'),
        IconButton: host('IconButton'),
        ListRow: host('ListRow'),
        Ltr: host('Ltr'),
        Notice: host('Notice'),
        Presence: (p: { show: boolean; children?: ReactNode }) => (p.show ? p.children : null),
        ProgressLine: () => null,
        Pressable: host('Pressable'),
        useTheme: () => ({ colors: {}, space: {} }),
        Row: host('Row'),
        Sheet: (p: { open: boolean; children?: ReactNode }) => (p.open ? mockElement('Sheet', null, p.children) : null),
        Spinner: () => null,
        Stack: host('Stack'),
        StatusDot: () => null,
        Text: host('Text'),
    };
});

const en = translator('en');
const CLOUD = 'accounts/fireworks/models/kimi-k2';
const local: ProviderSummary = { id: 'local', name: 'Local', remote: false, privacy_notice: en('providers.local.notice'), configured: true, blocked: false };
const fireworks = (blocked: boolean): ProviderSummary => ({
    id: 'fireworks',
    name: 'Fireworks AI',
    remote: true,
    privacy_notice: en('providers.fireworks.notice'),
    configured: true,
    blocked,
});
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
const active: ActiveModel = { provider: 'local', model: 'Gemma-4-E4B-it-GGUF', display_name: 'Gemma 4 E4B', label: null, remote: false, inference_remote: false, is_default: true, downloaded: true };
const chat = (model: string, display_name: string, provider: 'local' | 'fireworks') => ({ model, display_name, provider, provider_name: null, default_model: model, default_display_name: display_name, customized: false });
const MODES: RunModesView = {
    active: 'local',
    modes: [
        { id: 'local', active: true, chat: chat('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B', 'local'), capabilities: [] },
        { id: 'cloud', active: false, chat: chat(CLOUD, 'Kimi K2', 'fireworks'), capabilities: [] },
    ],
};

type Root = ReturnType<typeof createRoot>;
const byId = (r: Root, testID: string) => r.container.queryAll((i) => i.props.testID === testID)[0];
const flush = async () => {
    for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

async function openMenu(localOnly: boolean, { turnRunning = false, onQueue = () => undefined, spendLine = null, localModels = [model('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B')], expanded = ['cloud'], phone, noPc = false }: { turnRunning?: boolean; onQueue?: (pick: QueuedPick | null) => void; spendLine?: string | null; localModels?: ProviderModel[]; expanded?: ('local' | 'cloud')[]; phone?: PhonePlace; noPc?: boolean } = {}) {
    const client = createFakeClient({
        providers: { providers: [local, fireworks(localOnly)], lemonade_error: null },
        activeModel: active,
        runModes: MODES,
        providerModels: {
            local: { provider: 'local', models: localModels },
            // Listed even under Local only, so the test shows the menu itself holds them off.
            fireworks: { provider: 'fireworks', models: [model(CLOUD, 'Kimi K2')] },
        },
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
    await act(async () => {
        r.render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={noPc ? null : client}>
                    <RunModeMenu spendLine={spendLine} open onClose={() => undefined} turnRunning={turnRunning} queued={null} onQueue={onQueue} switchError={null} onSwitchError={() => undefined} pickAfterDownload={null} onPickAfterDownload={() => undefined} initialExpanded={expanded} phone={phone} />
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
    });
    await flush();
    const done = async () => {
        await act(async () => r.unmount());
        queryClient.clear();
    };
    return { client, r, done };
}

describe('run mode menu support tags', () => {
    it('tags Verified green and Untested amber after the name, leaving the size in the muted line', async () => {
        const { r, done } = await openMenu(false, {
            expanded: ['local'],
            localModels: [{ ...model('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B'), support: 'verified', size_gb: 5.1 }, { ...model('Qwen3-4B', 'Qwen3 4B'), support: 'untested', size_gb: 2.5 }],
        });
        const badges = (id: string) => byId(r, `model-row-${id}`).queryAll((i) => i.type === 'Badge');
        expect(badges('Gemma-4-E4B-it-GGUF').map((b) => [b.props.label, b.props.tone])).toEqual([[en('setup.label.verified'), 'success']]);
        expect(badges('Qwen3-4B').map((b) => [b.props.label, b.props.tone])).toEqual([[en('setup.label.untested'), 'warning']]);
        const text = JSON.stringify(byId(r, 'model-row-Qwen3-4B').props.accessibilityLabel);
        expect(text).toContain(en('setup.label.untested'));
        await done();
    });
});

describe('run mode menu cloud cost', () => {
    it('shows the cost line under the Cloud row only, when the composer row has no room for it', async () => {
        const { r, done } = await openMenu(false, { spendLine: 'This chat $12.34 · today $56.78' });
        expect(byId(r, 'run-mode-spend').props.children).toBe('This chat $12.34 · today $56.78');
        expect(byId(r, 'run-mode-cloud').queryAll((i) => i.props.testID === 'run-mode-spend')).toHaveLength(1);
        expect(byId(r, 'run-mode-local').queryAll((i) => i.props.testID === 'run-mode-spend')).toHaveLength(0);
        await done();
    });

    it('shows no cost line when there is none to move', async () => {
        const { r, done } = await openMenu(false);
        expect(byId(r, 'run-mode-spend')).toBeUndefined();
        await done();
    });
});

describe('run mode menu cloud consent', () => {
    it("shows the provider's notice before Local moves to Cloud, and switches only on Use", async () => {
        const { client, r, done } = await openMenu(false);
        await act(async () => byId(r, 'run-mode-row-cloud').props.onPress());
        const consent = byId(r, `model-consent-${CLOUD}`);
        expect(consent.props.message).toBe(en('providers.fireworks.notice'));
        expect(consent.props.action.label).toBe(en('modelMenu.useModel', { name: 'Kimi K2' }));
        expect(client.runModeCalls).toEqual([]);

        await act(async () => consent.props.onDismiss());
        await flush();
        expect(byId(r, `model-consent-${CLOUD}`)).toBeUndefined();
        expect(client.runModeCalls).toEqual([]);

        await act(async () => byId(r, 'run-mode-row-cloud').props.onPress());
        await act(async () => byId(r, `model-consent-${CLOUD}`).props.action.onPress());
        await flush();
        expect(client.runModeCalls).toEqual([{ call: 'select', mode: 'cloud' }]);
        expect(client.selected).toEqual([]);
        await done();
    });

    it("asks the same before a cloud model picked from Cloud's list", async () => {
        const { client, r, done } = await openMenu(false);
        await act(async () => byId(r, `model-row-${CLOUD}`).props.onPress());
        expect(byId(r, `model-consent-${CLOUD}`).props.message).toBe(en('providers.fireworks.notice'));
        expect(client.selected).toEqual([]);
        await act(async () => byId(r, `model-consent-${CLOUD}`).props.action.onPress());
        await flush();
        expect(client.selected).toEqual([CLOUD]);
        await done();
    });

    it('queues Cloud for the next message while a reply runs, still only after consent', async () => {
        const onQueue = jest.fn();
        const { client, r, done } = await openMenu(false, { turnRunning: true, onQueue });
        await act(async () => byId(r, 'run-mode-row-cloud').props.onPress());
        expect(onQueue).not.toHaveBeenCalled();
        await act(async () => byId(r, `model-consent-${CLOUD}`).props.action.onPress());
        expect(onQueue).toHaveBeenCalledWith({ model: CLOUD, name: 'Kimi K2', mode: 'cloud' });
        expect(client.runModeCalls).toEqual([]);
        expect(client.selected).toEqual([]);
        await done();
    });

    it('offers no cloud model under Local only and says why', async () => {
        const { client, r, done } = await openMenu(true);
        expect(byId(r, 'model-blocked-fireworks').props.children).toBe(en('settings.privacy.localOnlyBlocked'));
        expect(byId(r, `model-row-${CLOUD}`)).toBeUndefined();
        await act(async () => byId(r, 'run-mode-row-cloud').props.onPress());
        await flush();
        expect(client.runModeCalls).toEqual([]);
        expect(client.selected).toEqual([]);
        await done();
    });
});

describe('run mode menu on this phone', () => {
    afterEach(() => {
        mockEngine = false;
    });

    it('has no "On this phone" group in a build without the engine', async () => {
        const { r, done } = await openMenu(false, { phone: { current: null, onChoose: jest.fn() } });
        expect(byId(r, 'phone-group')).toBeUndefined();
        await done();
    });

    it('adds the group after Cloud in a build with the engine, handing it the chat\'s place', async () => {
        mockEngine = true;
        const onChoose = jest.fn();
        const { r, done } = await openMenu(false, { phone: { current: null, onChoose } });
        expect(byId(r, 'phone-group').props).toMatchObject({ current: null, onChoose });
        await done();
    });

    it('in a chat on this phone, marks no PC model and asks before any PC pick, which runs only after the answer', async () => {
        mockEngine = true;
        let go: (() => void) | null = null;
        const beforePc = jest.fn((next: () => void) => {
            go = next;
        });
        const { client, r, done } = await openMenu(false, { expanded: ['local', 'cloud'], phone: { current: 'small', onChoose: jest.fn(), beforePc } });
        expect(byId(r, 'run-mode-row-local').props.selected).toBe(false);
        await act(async () => byId(r, 'model-row-Gemma-4-E4B-it-GGUF').props.onPress());
        await flush();
        expect(beforePc).toHaveBeenCalledTimes(1);
        expect(client.selected).toEqual([]);
        await act(async () => go!());
        await flush();
        expect(client.selected).toEqual(['Gemma-4-E4B-it-GGUF']);
        await done();
    });

    it('asks the same before a mode is picked from this phone', async () => {
        mockEngine = true;
        const beforePc = jest.fn();
        const { client, r, done } = await openMenu(false, { phone: { current: 'small', onChoose: jest.fn(), beforePc } });
        await act(async () => byId(r, 'run-mode-row-local').props.onPress());
        await flush();
        expect(beforePc).toHaveBeenCalledTimes(1);
        expect(client.runModeCalls).toEqual([]);
        await done();
    });

    it('with no PC paired, says the PC models need one and still offers the phone', async () => {
        mockEngine = true;
        const { r, done } = await openMenu(false, { noPc: true, phone: { current: null, onChoose: jest.fn() } });
        expect(byId(r, 'run-mode-no-pc').props.children).toBe(en('mobileApp.noPc.needs'));
        expect(byId(r, 'run-mode-row-local')).toBeUndefined();
        expect(byId(r, 'phone-group')).toBeDefined();
        await done();
    });
});

describe('switchAfterFailed', () => {
    it("keeps the PC's reason off the sentence and hands it over as the detail line", () => {
        const failed = switchAfterFailed('Qwen3-4B-GGUF', new GaiaApiError(500, 'out of memory'), appTranslator('en'));
        expect(failed.message).not.toContain('out of memory');
        expect(failed.message).toContain('Qwen3-4B-GGUF');
        expect(failed.detail).toBe('500 out of memory');
    });
});
