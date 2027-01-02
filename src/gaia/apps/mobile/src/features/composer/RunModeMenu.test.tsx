// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot } from 'test-renderer';

import { isolate } from '@webui/i18n/registry';
import { translator } from '@webui/i18n/translator';

import type { ActiveModel, ProviderModel, ProviderSummary, RunModesView } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data/GaiaClientProvider';

import { GaiaApiError, GaiaNetworkError } from '@/api/errors';
import { retryUntilPcAnswers } from '@/data/queryRetry';
import { translator as appTranslator } from '@/i18n/useT';

import { usePcReachStore } from '@/state/pcReach';

import { LIST_WAIT_MS } from './ModelsWait';
import { RunModeMenu, switchAfterFailed, type PhonePlace, type QueuedPick } from './RunModeMenu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@/features/settings/openSettings', () => ({ openSettings: jest.fn() }));
let mockEngine = false;
jest.mock('@/features/unreachable/usePcName', () => ({ usePcName: () => 'studio' }));
jest.mock('@/features/pairing/routes', () => ({ useActiveConnection: () => null, hasTailnetRoute: () => false }));
jest.mock('@/features/offline/offlineStore', () => ({ offlineEngineAvailable: () => mockEngine }));
jest.mock('@/features/offline/PhoneModelGroup', () => ({
    PhoneModelGroup: (props: Record<string, unknown>) => jest.requireActual('react').createElement('PhoneModelGroup', { ...props, testID: 'phone-group' }),
}));
// The sheet itself is covered by lowDiskDownload.native.test; this menu's ui kit is a stand-in.
const mockAsk = jest.fn<Promise<boolean>, [{ body: string[] }]>();
jest.mock('@/features/setup/sheets/ConfirmSheet', () => ({ useConfirmSheet: () => ({ ask: mockAsk, sheet: null }) }));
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
        useTheme: () => ({ colors: {}, space: { xs: 4, md: 12, lg: 16 } }),
        Row: host('Row'),
        Sheet: (p: { open: boolean; children?: ReactNode }) => (p.open ? mockElement('Sheet', null, p.children) : null),
        SmallButton: host('SmallButton'),
        Spinner: () => null,
        Stack: host('Stack'),
        PRESSABLE_MIN_SIZE: 48,
        StatusDot: () => null,
        Swap: (p: { children?: ReactNode }) => p.children,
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
let fakeTime = false;
const flush = async () => {
    for (let i = 0; i < 6; i++) await act(async () => (fakeTime ? jest.advanceTimersByTimeAsync(1) : new Promise((resolve) => setTimeout(resolve, 0))));
};

async function openMenu(localOnly: boolean, { turnRunning = false, onQueue = () => undefined, spendLine = null, localModels = [model('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B')], expanded = ['cloud'], phone, noPc = false, override, retry = false, onClose = () => undefined }: { turnRunning?: boolean; onQueue?: (pick: QueuedPick | null) => void; spendLine?: string | null; localModels?: ProviderModel[]; expanded?: ('local' | 'cloud')[]; phone?: PhonePlace; noPc?: boolean; override?: Partial<ReturnType<typeof createFakeClient>>; retry?: false | typeof retryUntilPcAnswers; onClose?: () => void } = {}) {
    const client = Object.assign(createFakeClient({
        providers: { providers: [local, fireworks(localOnly)], lemonade_error: null },
        activeModel: active,
        runModes: MODES,
        providerModels: {
            local: { provider: 'local', models: localModels },
            // Listed even under Local only, so the test shows the menu itself holds them off.
            fireworks: { provider: 'fireworks', models: [model(CLOUD, 'Kimi K2')] },
        },
    }), override);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry, retryDelay: 1 }, mutations: { retry: false } } });
    const r = createRoot({ textComponentTypes: ['Text', 'RCTText'] });
    await act(async () => {
        r.render(
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={noPc ? null : client}>
                    <RunModeMenu spendLine={spendLine} open onClose={onClose} turnRunning={turnRunning} queued={null} onQueue={onQueue} switchError={null} onSwitchError={() => undefined} pickAfterDownload={null} onPickAfterDownload={() => undefined} initialExpanded={expanded} phone={phone} />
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

describe('run mode menu unavailable cloud model', () => {
    it('tags a model the provider no longer serves, and it stays selectable', async () => {
        const gone = { ...model(CLOUD, 'Kimi K2'), provider_missing: true };
        const { r, done } = await openMenu(false, { override: { listProviderModels: async (provider: string) => ({ provider, models: provider === 'fireworks' ? [gone] : [] }) } });
        const row = byId(r, `model-row-${CLOUD}`);
        expect(row.queryAll((i) => i.type === 'Badge').map((b) => [b.props.label, b.props.tone])).toEqual([['Unavailable', 'warning']]);
        expect(row.props.accessibilityLabel).toContain('Unavailable');
        expect(row.props.disabled).toBeFalsy();
        await done();
    });

    const goneModels = { override: { listProviderModels: async (provider: string) => ({ provider, models: provider === 'fireworks' ? [{ ...model(CLOUD, 'Kimi K2'), provider_missing: true }] : [] }) } };

    it("says so on the Cloud row's summary, with the list closed", async () => {
        const { r, done } = await openMenu(false, { ...goneModels, expanded: [] });
        const row = byId(r, 'run-mode-row-cloud');
        expect(row.props.detail).toContain('Kimi K2');
        expect(row.props.detail).toContain('Unavailable');
        expect(row.props.detailTone).toBe('warning');
        await done();
    });

    const says = en('failedTurn.providerMissing', { provider: 'Fireworks AI', model: isolate('Kimi K2', 'ltr') });

    it.each([
        ['its row', `model-row-${CLOUD}`, `model-gone-${CLOUD}`, { selected: [CLOUD], modes: [] }],
        ['the Cloud row', 'run-mode-row-cloud', 'mode-gone-cloud', { selected: [], modes: [{ call: 'select', mode: 'cloud' }] }],
    ])('tapping %s says so and switches only after its button and the consent', async (_name, id, noticeId, after) => {
        const onClose = jest.fn();
        const { client, r, done } = await openMenu(false, { ...goneModels, onClose });
        await act(async () => byId(r, id).props.onPress());
        await flush();
        expect(client.selected).toEqual([]);
        expect(client.runModeCalls).toEqual([]);
        expect(byId(r, `model-consent-${CLOUD}`)).toBeUndefined();
        const notice = byId(r, noticeId);
        expect(notice.props).toMatchObject({ tone: 'warning', message: says });
        expect(notice.props.action.label).toBe(en('modelMenu.useModel', { name: 'Kimi K2' }));

        await act(async () => notice.props.action.onPress());
        await flush();
        expect(client.selected).toEqual([]);
        expect(client.runModeCalls).toEqual([]);
        expect(byId(r, noticeId)).toBeUndefined();

        await act(async () => byId(r, `model-consent-${CLOUD}`).props.action.onPress());
        await flush();
        expect(client.selected).toEqual(after.selected);
        expect(client.runModeCalls).toEqual(after.modes);
        expect(onClose).not.toHaveBeenCalled();
        await done();
    });

    it('a second tap on the row still asks rather than switching', async () => {
        const { client, r, done } = await openMenu(false, goneModels);
        for (const id of [`model-row-${CLOUD}`, `model-row-${CLOUD}`, 'run-mode-row-cloud', 'run-mode-row-cloud']) {
            await act(async () => byId(r, id).props.onPress());
            await flush();
        }
        expect(byId(r, 'mode-gone-cloud')).toBeDefined();
        expect(byId(r, `model-gone-${CLOUD}`)).toBeUndefined();
        expect(client.selected).toEqual([]);
        expect(client.runModeCalls).toEqual([]);
        await done();
    });

    it('takes the message away when another model is chosen', async () => {
        const listProviderModels = async (provider: string) => ({ provider, models: provider === 'fireworks' ? [{ ...model(CLOUD, 'Kimi K2'), provider_missing: true }] : [model('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B')] });
        const { r, done } = await openMenu(false, { override: { listProviderModels }, expanded: ['local', 'cloud'], turnRunning: true });
        await act(async () => byId(r, `model-row-${CLOUD}`).props.onPress());
        expect(byId(r, `model-gone-${CLOUD}`)).toBeDefined();
        await act(async () => byId(r, 'model-row-Gemma-4-E4B-it-GGUF').props.onPress());
        await flush();
        expect(byId(r, `model-gone-${CLOUD}`)).toBeUndefined();
        await done();
    });

    it('shows the message with no button on the one in use', async () => {
        const remote: ActiveModel = { ...active, provider: 'fireworks', model: CLOUD, display_name: 'Kimi K2', remote: true, inference_remote: true };
        const onClose = jest.fn();
        const { r, done } = await openMenu(false, { override: { ...goneModels.override, getActiveModel: async () => remote }, onClose });
        expect(byId(r, `model-gone-${CLOUD}`).props.action).toBeUndefined();
        await act(async () => byId(r, 'run-mode-row-cloud').props.onPress());
        expect(onClose).toHaveBeenCalled();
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

describe('run mode menu order and waiting for the PC', () => {
    afterEach(() => {
        mockEngine = false;
        fakeTime = false;
        jest.useRealTimers();
        usePcReachStore.setState({ reach: 'answered', catchingUp: false });
    });

    const phonePlace = { current: null, onChoose: () => undefined };
    const texts = (r: Root, text: string) => r.container.queryAll((i) => i.type === 'Text' && i.props.children === text);
    const never = () => new Promise<never>(() => undefined);
    const tryAgain = (r: Root) => byId(r, 'models-try-again');

    it('lists "On this phone" before the PC modes', async () => {
        mockEngine = true;
        const { r, done } = await openMenu(false, { phone: phonePlace });
        const order = r.container.queryAll((i) => i.props.testID === 'phone-group' || i.props.testID === 'run-mode-row-local').map((i) => i.props.testID);
        expect(order).toEqual(['phone-group', 'run-mode-row-local']);
        await done();
    });

    const headerCheck = (r: Root) => byId(r, 'run-mode-row-local').props.accessory;

    it('checks the mode header only while its open list shows no check of its own', async () => {
        const closed = await openMenu(false, { expanded: [] });
        expect(headerCheck(closed.r)).toBeDefined();
        expect(byId(closed.r, 'run-mode-row-local').props.selected).toBe(true);
        await closed.done();

        const open = await openMenu(false, { expanded: ['local'] });
        expect(headerCheck(open.r)).toBeUndefined();
        expect(byId(open.r, 'run-mode-row-local').props.selected).toBe(true);
        await open.done();

        const loading = await openMenu(false, { expanded: ['local'], override: { listProviderModels: never } });
        expect(headerCheck(loading.r)).toBeDefined();
        await loading.done();

        const without = await openMenu(false, { expanded: ['local'], localModels: [model('Qwen3-4B', 'Qwen3 4B')] });
        expect(headerCheck(without.r)).toBeDefined();
        await without.done();
    });

    it('joins the header fill to the selected row only where that row comes first', async () => {
        // A plain View, which the web project renders with data-testid.
        const joined = (r: Root) => r.container.queryAll((i) => [i.props.testID, i.props['data-testid']].includes('run-mode-joined-local')).length > 0;
        const first = await openMenu(false, { expanded: ['local'] });
        expect(joined(first.r)).toBe(true);
        await first.done();
        const second = await openMenu(false, { expanded: ['local'], localModels: [model('Qwen3-4B', 'Qwen3 4B'), model('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B')] });
        expect(joined(second.r)).toBe(false);
        await second.done();
    });

    it('shows one loading line, and no mode rows, while the modes load', async () => {
        const { r, done } = await openMenu(false, { expanded: ['local'], override: { getRunModes: never, listProviderModels: never } });
        expect(texts(r, en('modelMenu.loading'))).toHaveLength(1);
        expect(byId(r, 'run-mode-row-local')).toBeUndefined();
        await done();
    });

    it("shows an open list's own loading line once the modes have loaded", async () => {
        const { r, done } = await openMenu(false, { expanded: ['local'], override: { listProviderModels: never } });
        expect(byId(r, 'run-mode-row-local')).toBeDefined();
        expect(texts(r, en('modelMenu.loading'))).toHaveLength(1);
        await done();
    });

    it("shows Cloud's open list as loading too", async () => {
        const { r, done } = await openMenu(false, { expanded: ['cloud'], override: { listProviderModels: never } });
        expect(texts(r, en('modelMenu.loading'))).toHaveLength(1);
        await done();
    });

    it('says the PC is away instead of spinning, keeps the phone, and brings the rows back by itself', async () => {
        mockEngine = true;
        usePcReachStore.setState({ reach: 'unreachable' });
        let away = true;
        const getRunModes = async () => {
            if (away) throw new GaiaNetworkError('https://pc.example', new Error('offline'));
            return MODES;
        };
        const { r, done } = await openMenu(false, { phone: phonePlace, retry: retryUntilPcAnswers, override: { getRunModes } });
        expect(byId(r, 'run-mode-away')).toBeDefined();
        expect(texts(r, en('mobileApp.unreachable.title', { pc: 'studio' }))).toHaveLength(1);
        expect(texts(r, en('modelMenu.loading'))).toHaveLength(0);
        expect(byId(r, 'run-mode-row-local')).toBeUndefined();
        expect(byId(r, 'run-mode-load-error')).toBeUndefined();
        expect(byId(r, 'phone-group')).toBeDefined();
        away = false;
        await act(async () => usePcReachStore.setState({ reach: 'answered' }));
        await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
        await flush();
        expect(byId(r, 'run-mode-away')).toBeUndefined();
        expect(byId(r, 'run-mode-row-local')).toBeDefined();
        await done();
    });

    it('says the PC is slow after the wait, asks again on Try again, and shows a late answer', async () => {
        jest.useFakeTimers();
        fakeTime = true;
        const answers: (() => void)[] = [];
        const getRunModes = jest.fn(() => new Promise<RunModesView>((resolve) => answers.push(() => resolve(MODES))));
        const { r, done } = await openMenu(false, { override: { getRunModes } });
        expect(tryAgain(r)).toBeUndefined();
        await act(async () => jest.advanceTimersByTimeAsync(LIST_WAIT_MS));
        expect(texts(r, en('mobileApp.models.pcSlow'))).toHaveLength(1);
        expect(texts(r, en('modelMenu.loading'))).toHaveLength(0);
        await act(async () => tryAgain(r).props.onPress());
        await flush();
        expect(getRunModes).toHaveBeenCalledTimes(2);
        expect(texts(r, en('modelMenu.loading'))).toHaveLength(1);
        await act(async () => jest.advanceTimersByTimeAsync(LIST_WAIT_MS));
        expect(tryAgain(r)).toBeDefined();
        await act(async () => answers[1]!());
        await flush();
        expect(tryAgain(r)).toBeUndefined();
        expect(byId(r, 'run-mode-row-local')).toBeDefined();
        await done();
    });

    it('does the same for an open list that never answers', async () => {
        jest.useFakeTimers();
        fakeTime = true;
        const listProviderModels = jest.fn(never);
        const { r, done } = await openMenu(false, { expanded: ['local'], override: { listProviderModels } });
        await act(async () => jest.advanceTimersByTimeAsync(LIST_WAIT_MS));
        expect(texts(r, en('mobileApp.models.pcSlow'))).toHaveLength(1);
        const asked = listProviderModels.mock.calls.length;
        await act(async () => tryAgain(r).props.onPress());
        await flush();
        expect(listProviderModels.mock.calls.length).toBeGreaterThan(asked);
        await done();
    });

    it.each(['getRunModes', 'listProviderSummaries'] as const)('shows a failed %s once, with Try again', async (name) => {
        const failing = jest.fn(async () => Promise.reject(new GaiaApiError(500, 'boom')));
        const { r, done } = await openMenu(false, { expanded: ['local', 'cloud'], override: { [name]: failing } });
        const notices = r.container.queryAll((i) => i.type === 'Notice' && i.props.tone === 'danger');
        expect(notices).toHaveLength(1);
        expect(notices[0]!.props.action.label).toBe(en('msg.tryAgain'));
        await act(async () => notices[0]!.props.action.onPress());
        await flush();
        expect(failing).toHaveBeenCalledTimes(2);
        await done();
    });

    it('shows one notice when every read fails the same way', async () => {
        const failing = async () => Promise.reject(new GaiaApiError(500, 'boom'));
        const { r, done } = await openMenu(false, { expanded: ['local', 'cloud'], override: { listProviderModels: failing } });
        expect(r.container.queryAll((i) => i.type === 'Notice' && i.props.tone === 'danger')).toHaveLength(1);
        await done();
    });
});

describe('run mode menu download on a nearly full drive', () => {
    const WARNING = 'This download leaves only 1.0 GB free.';
    const missing = { ...model('Qwen3-4B', 'Qwen3 4B'), downloaded: false, size_gb: 2.5 };

    const download = async (yes: boolean) => {
        mockAsk.mockReset();
        mockAsk.mockResolvedValue(yes);
        const sent: boolean[] = [];
        const downloadSetupModel = async (_id: string, acknowledged: boolean) => {
            sent.push(acknowledged);
            if (!acknowledged) throw new GaiaApiError(409, WARNING, undefined, undefined, { code: 'low_disk', message: WARNING, acknowledge: 'acknowledge_low_disk' });
            return { state: 'running' as const };
        };
        const menu = await openMenu(false, { expanded: ['local'], localModels: [model('Gemma-4-E4B-it-GGUF', 'Gemma 4 E4B'), missing], override: { downloadSetupModel } });
        await act(async () => byId(menu.r, 'model-row-Qwen3-4B').props.onPress());
        await act(async () => byId(menu.r, 'model-download-confirm-Qwen3-4B').props.action.onPress());
        await flush();
        expect(mockAsk.mock.calls.map(([request]) => request.body)).toEqual([[WARNING]]);
        return { ...menu, sent };
    };

    it('sends the flag only after a yes', async () => {
        const { sent, done } = await download(true);
        expect(sent).toEqual([false, true]);
        await done();
    });

    it('sends nothing more and shows no error after a cancel', async () => {
        const { r, sent, done } = await download(false);
        expect(sent).toEqual([false]);
        expect(byId(r, 'run-mode-error')).toBeUndefined();
        await done();
    });
});
