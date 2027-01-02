// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, type ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SetupPlan, SetupRunStatus } from '@webui/types';

import type { ImageSettings, SystemStatus } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { ConnectionBanner } from '@/features/banners/ConnectionBanner';
import Advanced from '@/features/settings/panes/Advanced';
import Images from '@/features/settings/panes/Images';
import { useDownloadQueue } from '@/features/settings/panes/model/downloadQueue';
import { LocalDownloads } from '@/features/settings/panes/model/LocalDownloads';
import { ModelList } from '@/features/settings/panes/model/ModelList';
import type { SetupStepContext } from '@/features/setup/SetupScreen';
import { DownloadStep } from '@/features/setup/steps/DownloadStep';
import { TestStep } from '@/features/setup/steps/TestStep';
import { translator } from '@/i18n/useT';
import { useBannerDismissedStore } from '@/state/bannerDismissed';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { colors } from '@/ui/tokens/generated';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/features/logs', () => ({ LogsCard: () => null }));

// The web project's renderer can't mount react-native-web's DOM or the sheet host.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const SHEET_WAIT = { timeout: 5000 };
const t = translator('en');
const FILLS: unknown[] = [colors.light.actionFill, colors.dark.actionFill];
const isFilled = (button: ReturnType<typeof screen.getByTestId>) => button.queryAll((n) => FILLS.includes(StyleSheet.flatten(n.props.style as ViewStyle)?.backgroundColor)).length > 0;

const WARNING = 'This download leaves only 1.0 GB free.';
const FIGURES = { need_gb: 23.3, free_gb: 28, free_up_gb: 5.3, reserve_gb: 10, path: 'D:\\models', drop: ['Want-GGUF'] };
const MEASURED = 'This download leaves only 4.7 GB free on D:\\models. Free 5.3 GB to keep 10 GB spare.';
const OTHER = 'Another download is running.';

type Answer = 'low_disk' | 'measured' | 'other';

const refusal = (answer: Answer, acknowledged: boolean) => {
    if (answer === 'other') return new GaiaApiError(409, OTHER);
    if (acknowledged) return null;
    return new GaiaApiError(409, WARNING, undefined, undefined, {
        code: 'low_disk',
        message: WARNING,
        acknowledge: 'acknowledge_low_disk',
        ...(answer === 'measured' ? FIGURES : null),
    });
};

function fakeClient(answer: Answer, data: FakeClientData) {
    const calls: unknown[] = [];
    const client = createFakeClient(data);
    client.downloadModel = async (model, options) => {
        const acknowledged = !!options?.acknowledgeLowDisk;
        calls.push({ model, force: !!options?.force, loadAfter: !!options?.loadAfter, acknowledged });
        const error = refusal(answer, acknowledged);
        if (error) throw error;
        return { status: 'downloading', model };
    };
    client.downloadSetupModel = async (model, acknowledged) => {
        calls.push({ model, acknowledged });
        const error = refusal(answer, acknowledged);
        if (error) throw error;
        return { state: 'running' };
    };
    return { client, calls };
}

const STATUS = {
    lemonade_running: true,
    lemonade_version: '10.8',
    model_loaded: 'Gemma-4-E4B-it-GGUF',
    expected_model_loaded: true,
    context_size_sufficient: true,
    model_downloaded: true,
    default_model_name: 'Gemma-4-E4B-it-GGUF',
    disk_space_gb: 120,
    memory_available_gb: 40,
    embedding_model_loaded: true,
    download_progress: null,
} as unknown as SystemStatus;

const FAILED_DOWNLOAD = {
    ...STATUS,
    model_loaded: null,
    init_state: 'ready',
    download_progress: { state: 'error', model_name: 'Gemma-4-E4B-it-GGUF', percent: 0, file: null, file_index: 1, total_files: 1, downloaded_bytes: 0, total_bytes: 0, message: 'Stopped.' },
} as unknown as SystemStatus;

const IMAGES = {
    model: 'SDXL-Turbo', size: null, steps: null, max_steps: 50,
    models: [{ id: 'SDXL-Turbo', recipe: null, downloaded: false, downloads_on_first_use: false, size_gb: 6.9, default_size: '512x512', default_steps: 4, sizes: ['512x512'] }],
    model_available: true, chat_model: 'Gemma-4-E4B-it-GGUF', chat_model_creates_images: true, pictures_turned_off: false,
} as ImageSettings;

const PLAN = {
    lemonade: { mode: 'gaia', url: null, reachable: true },
    chat_model: { id: 'chat', user_set: false, size_gb: 10, downloaded: true },
    recommended_model: 'chat', decided_after_server: false, memory_gb: 64, memory_source: null, options: [], models: [],
    download_gb: 0, disk: { path: '/', free_gb: 1, source: 'local' }, catalog: [],
} as unknown as SetupPlan;

const row = (state: string, error_kind: string | null = null) => ({
    id: 'chat', roles: ['chat'], state, bytes_done: 0, bytes_total: 1000, speed_bps: 0, eta_s: null,
    error: null, error_kind, can_retry: true, retrying_until: null, downloaded_before_gb: null,
});
const run = (state: string, error_kind: string | null = null) =>
    ({ state: 'failed', models: [row(state, error_kind)] }) as unknown as SetupRunStatus;

const BROKEN_RUN = {
    state: 'failed',
    models: [],
    tests: [{ job: 'chat', state: 'failed', kind: 'broken', subject: 'chat' }],
} as unknown as SetupRunStatus;

interface Entry {
    name: string;
    data: FakeClientData;
    ui: ReactNode;
    press: () => Promise<void>;
    /** The request as first sent; the repeat differs only in `acknowledged`. */
    sent: Record<string, unknown>;
    /** False where a failed start is not worded on this screen. */
    wordsErrors?: boolean;
}

const tap = async (testID: string) => void (await fireEvent.press(await screen.findByTestId(testID)));
const tapText = async (text: string) => void (await fireEvent.press(await screen.findByText(text)));

const ENTRIES: Entry[] = [
    {
        name: 'Settings download',
        data: { status: { ...STATUS, model_downloaded: false, model_loaded: null } as SystemStatus },
        ui: <Advanced />,
        press: () => tap('advanced-download'),
        sent: { model: 'Gemma-4-E4B-it-GGUF', force: false, loadAfter: true },
        wordsErrors: false,
    },
    {
        name: 'Settings download again',
        data: { status: STATUS },
        ui: <Advanced />,
        press: async () => {
            await screen.findByText(/More details/);
            if (!screen.queryByTestId('advanced-redownload')) await fireEvent.press(screen.getByText(/More details/));
            await tap('advanced-redownload');
        },
        sent: { model: 'Gemma-4-E4B-it-GGUF', force: true, loadAfter: false },
        wordsErrors: false,
    },
    {
        name: 'failed download banner',
        data: { status: FAILED_DOWNLOAD },
        ui: <ConnectionBanner />,
        press: () => tapText(t('docs.retry')),
        sent: { model: 'Gemma-4-E4B-it-GGUF', force: false, loadAfter: true },
        wordsErrors: false,
    },
    {
        name: 'image model',
        data: { imageSettings: IMAGES },
        ui: <Images />,
        press: () => tap('images-download'),
        sent: { model: 'SDXL-Turbo', force: false, loadAfter: false },
    },
    {
        name: 'model list',
        data: {},
        ui: (
            <ModelList
                provider="local"
                remote={false}
                models={[{ id: 'Want-GGUF', display_name: 'Want', context_length: null, downloaded: false, labels: [], rank: null, note: null, evidence: null, available: true }]}
                activeModel={null}
                switching={null}
                asked={null}
                onAsk={jest.fn()}
                onUse={jest.fn()}
                onRefresh={jest.fn()}
            />
        ),
        press: () => tap('model-download-Want-GGUF'),
        sent: { model: 'Want-GGUF', force: false, loadAfter: false },
    },
    {
        name: 'downloads retry',
        data: { setupPlan: PLAN, setupStatus: run('failed') },
        ui: <LocalDownloads />,
        press: () => tap('download-retry'),
        sent: { model: 'chat' },
    },
    {
        name: 'downloads retry of a file that did not load',
        data: { setupPlan: PLAN, setupStatus: run('failed', 'verify') },
        ui: <LocalDownloads />,
        press: () => tap('download-retry'),
        sent: { model: 'chat' },
    },
    {
        name: 'downloads resume',
        data: { setupPlan: PLAN, setupStatus: run('cancelled') },
        ui: <LocalDownloads />,
        press: () => tapText(t('setup.progress.resume')),
        sent: { model: 'chat' },
    },
    {
        name: 'downloads resume all',
        data: { setupPlan: PLAN, setupStatus: run('cancelled') },
        ui: <LocalDownloads />,
        press: () => tapText(t('setup.progress.resumeAll')),
        sent: { model: 'chat' },
    },
    {
        name: 'setup test download again',
        data: {},
        ui: <TestStep ctx={{ run: BROKEN_RUN, plan: PLAN, goTo: jest.fn(), startedRun: jest.fn() } as unknown as SetupStepContext} />,
        press: async () => {
            await tapText(t('setup.test.downloadItAgain'));
            await tap('confirm-ok');
        },
        sent: { model: 'chat' },
    },
    {
        name: 'setup resume of one model',
        data: { setupPlan: PLAN, setupStatus: run('cancelled') },
        ui: <DownloadStep ctx={{ run: run('cancelled'), plan: PLAN, goTo: jest.fn(), startedRun: jest.fn() } as unknown as SetupStepContext} />,
        press: () => tapText(t('setup.progress.resume')),
        sent: { model: 'chat' },
    },
];

async function mount(entry: Entry, answer: Answer) {
    const { client, calls } = fakeClient(answer, entry.data);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await render(
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{entry.ui}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return { calls, done: () => queryClient.clear() };
}

describeNative.each(ENTRIES)('a nearly full drive: $name', (entry) => {
    beforeEach(() => {
        useDownloadQueue.getState().clear();
        useBannerDismissedStore.setState(useBannerDismissedStore.getInitialState());
    });

    it('asks with the PC\'s words, and a yes repeats the request with the flag', async () => {
        const { calls, done } = await mount(entry, 'low_disk');
        await entry.press();
        await screen.findByText(WARNING, {}, SHEET_WAIT);
        expect(screen.getByText(t('setup.confirm.lowDiskTitle'))).toBeTruthy();
        expect(screen.getByText(t('setup.confirm.downloadAnyway'))).toBeTruthy();
        // The safe answer is the filled button.
        expect(isFilled(screen.getByTestId('confirm-cancel'))).toBe(true);
        expect(isFilled(screen.getByTestId('confirm-ok'))).toBe(false);
        expect(calls).toEqual([{ ...entry.sent, acknowledged: false }]);
        await fireEvent.press(screen.getByTestId('confirm-ok'));
        await waitFor(() => expect(calls).toEqual([{ ...entry.sent, acknowledged: false }, { ...entry.sent, acknowledged: true }]));
        done();
    });

    it('says how much space to free from the PC\'s figures, without naming the model', async () => {
        const { done } = await mount(entry, 'measured');
        await entry.press();
        expect(await screen.findByText(MEASURED, {}, SHEET_WAIT)).toBeTruthy();
        done();
    });

    it('a cancel sends nothing more and shows no error', async () => {
        const { calls, done } = await mount(entry, 'low_disk');
        await entry.press();
        await screen.findByText(WARNING, {}, SHEET_WAIT);
        await fireEvent.press(screen.getByTestId('confirm-cancel'));
        await waitFor(() => expect(screen.queryByText(WARNING)).toBeNull(), SHEET_WAIT);
        expect(calls).toEqual([{ ...entry.sent, acknowledged: false }]);
        // The same button works again, and asks again: a yes never carries over.
        await entry.press();
        await waitFor(() => expect(calls).toHaveLength(2), SHEET_WAIT);
        expect(calls[1]).toEqual({ ...entry.sent, acknowledged: false });
        done();
    });

    it('any other refusal is not asked about', async () => {
        const { calls, done } = await mount(entry, 'other');
        await entry.press();
        await waitFor(() => expect(calls).toHaveLength(1));
        if (entry.wordsErrors !== false) expect(await screen.findByText(new RegExp(OTHER))).toBeTruthy();
        expect(screen.queryByText(t('setup.confirm.lowDiskTitle'))).toBeNull();
        expect(calls).toEqual([{ ...entry.sent, acknowledged: false }]);
        done();
    });
});
