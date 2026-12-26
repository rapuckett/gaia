// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { downloadState, fakeNotifier, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import type { OfflineDownloadState } from '../../../optional-modules/gaia-offline-engine';
import { SPACE_MARGIN_BYTES } from './engineConfig';
import { OFFLINE_MODELS, setSmallModelOfferedForTests } from './modelFiles';
import { OfflineModelCard, OfflineModelPicker } from './OfflineModelCard';
import { setOfflineNotifier, STALL_MS, stopFollowingDownloads, useOfflineStore } from './offlineStore';
import { SmallWithdrawnNotice } from './SmallWithdrawnNotice';

const LARGE = OFFLINE_MODELS.large;
const MODEL_PLAN = LARGE.plan!;
const OFFLINE_MODEL = { bytes: LARGE.bytes };
// What the card hands the native downloader to post when the download ends.
const NOTICE = expect.objectContaining({ readyTitle: 'Offline model downloaded', failedTitle: 'Offline model download stopped' });

// Every case answers the notification question itself and leaves the store following nothing.
beforeEach(() => setOfflineNotifier(fakeNotifier()));
afterEach(() => {
    stopFollowingDownloads();
    setOfflineNotifier(null);
});

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
// These cover the Small model as offered; the flag-off tests turn it back off.
const INITIAL = { ...useOfflineStore.getState(), selected: 'small' as const };
beforeEach(() => setSmallModelOfferedForTests(true));
afterEach(() => setSmallModelOfferedForTests());
const ISOLATES = /[\u2066-\u2069]/g;

function wrapper({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>{children}</SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>
    );
}

type Node = ReturnType<typeof screen.getByTestId> | string;
const flat = (node: Node): string => (typeof node === 'string' ? node : node.children.map(flat).join(''));

/** An element's text with its direction isolates taken out. */
function textOf(testID: string): string {
    return flat(screen.getByTestId(testID)).replace(ISOLATES, '').replace(/\u00A0›/g, ' ›');
}

async function show(download: OfflineDownloadState, free = 120_000_000_000, copied: string | null = null) {
    const engine = fakeOfflineEngine(READY_FOLDER, { download, free, copied });
    mockNative = engine.native;
    await render(<OfflineModelCard />, { wrapper });
    return engine;
}

// The card follows the picker; these cases were written for the Large model's numbers.
const LARGE_SELECTED = { ...INITIAL, selected: 'large' as const };

describeNative('offline model card', () => {
    beforeEach(() => useOfflineStore.setState(LARGE_SELECTED, true));
    afterEach(() => {
        mockNative = null;
    });

    it('keeps Download off, with the reason, when the phone has less free than the model plus 2 GB', async () => {
        const engine = await show(downloadState('none'), OFFLINE_MODEL.bytes + SPACE_MARGIN_BYTES - 100_000_000);
        expect(textOf('offline-space')).toBe('This phone needs 48.9 GB free and has 48.8 GB.');
        const download = screen.getByTestId('offline-download');
        expect(download).toBeDisabled();
        expect(screen.getByLabelText(/^Download\. This phone needs .*48\.9 GB.* free and has .*48\.8 GB/)).toBeTruthy();
        await fireEvent.press(download);
        expect(engine.native.startDownload).not.toHaveBeenCalled();
    });

    it('offers Download with the size and free space, and sends the pinned plan', async () => {
        const engine = await show(downloadState('none'));
        expect(screen.getByText(/Large is .*46\.9 GB.*\. It downloads over Wi\u2011Fi only/)).toBeTruthy();
        expect(textOf('offline-space')).toBe('This phone has 120.0 GB free.');
        await fireEvent.press(screen.getByTestId('offline-download'));
        expect(engine.native.startDownload).toHaveBeenCalledWith(LARGE.folder, MODEL_PLAN, NOTICE);
        await waitFor(() => expect(screen.getByTestId('offline-download-pause')).toBeTruthy());
    });

    it.each<[string, OfflineDownloadState, string, 'pause' | 'resume' | 'retry' | 'none']>([
        ['downloading', downloadState('downloading', { receivedBytes: 12_400_000_000 }), '12.4 GB of 46.9 GB', 'pause'],
        ['waiting for Wi-Fi', downloadState('waitingWifi', { receivedBytes: 12_400_000_000 }), 'Paused until this phone is on Wi\u2011Fi.', 'none'],
        ['paused', downloadState('paused', { receivedBytes: 12_400_000_000 }), 'Paused. 12.4 GB of 46.9 GB downloaded.', 'resume'],
        ['checking', downloadState('checking', { receivedBytes: OFFLINE_MODEL.bytes, checked: 3 }), 'Checking the downloaded files (3 of 37).', 'none'],
        [
            'stopped',
            downloadState('stopped', { receivedBytes: 12_400_000_000, error: 'The network connection was lost.' }),
            'The download stopped: The network connection was lost. Retry picks up where it left off.',
            'retry',
        ],
        [
            'fetching a file again',
            downloadState('downloading', { receivedBytes: 30_000_000_000, refetching: 'model-00006-of-00011.safetensors' }),
            "Downloading model-00006-of-00011.safetensors again: it didn't match.",
            'pause',
        ],
        ['ready', downloadState('ready'), 'Large is ready (46.9 GB).', 'none'],
    ])('says where it stands while %s', async (_name, state, line, action) => {
        await show(state);
        expect(textOf('offline-download-status')).toBe(line);
        expect(!!screen.queryByTestId('offline-download-pause')).toBe(action === 'pause');
        expect(!!screen.queryByTestId('offline-download-resume')).toBe(action === 'resume');
        expect(!!screen.queryByTestId('offline-download-retry')).toBe(action === 'retry');
    });

    it('offers only Cancel while it waits for Wi-Fi, since it picks up by itself once Wi-Fi is back', async () => {
        await show(downloadState('waitingWifi', { receivedBytes: 12_400_000_000 }));
        expect(screen.queryByTestId('offline-download-pause')).toBeNull();
        expect(screen.queryByTestId('offline-download-resume')).toBeNull();
        expect(screen.getByTestId('offline-download-cancel')).toBeTruthy();
    });

    it('labels the progress bar with the percent for a screen reader', async () => {
        await show(downloadState('downloading', { receivedBytes: 12_400_000_000 }));
        const bar = screen.getByLabelText('Downloading the offline model, 26 percent');
        expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 26 });
    });

    it('keeps a download the person paused paused until Resume', async () => {
        const engine = await show(downloadState('paused', { receivedBytes: 12_400_000_000 }));
        expect(textOf('offline-download-status')).toBe('Paused. 12.4 GB of 46.9 GB downloaded.');
        expect(engine.native.startDownload).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('offline-download-resume'));
        expect(engine.native.startDownload).toHaveBeenCalledWith(LARGE.folder, MODEL_PLAN, NOTICE);
    });

    it('asks before Cancel deletes the download, and Keep it keeps it', async () => {
        const engine = await show(downloadState('paused', { receivedBytes: 12_400_000_000 }));
        await fireEvent.press(screen.getByTestId('offline-download-cancel'));
        expect(await screen.findByText('Delete the download?')).toBeTruthy();
        expect(screen.getByText(/This deletes the .*12\.4 GB.* downloaded so far\. You'd start again from the beginning\./)).toBeTruthy();
        await fireEvent.press(screen.getByText('Keep it'));
        expect(engine.native.deleteDownload).not.toHaveBeenCalled();

        // The screen behind the sheet comes back once it has closed.
        await fireEvent.press(await screen.findByTestId('offline-download-cancel', {}, { timeout: 5000 }));
        await fireEvent.press(await screen.findByTestId('confirm-ok'));
        await waitFor(() => expect(engine.native.deleteDownload).toHaveBeenCalledTimes(1));
        expect(await screen.findByTestId('offline-download')).toBeTruthy();
    });

    it('asks before deleting a finished model, and unloads nothing it did not load', async () => {
        const engine = await show(downloadState('ready'));
        await fireEvent.press(screen.getByTestId('offline-model-delete'));
        expect(await screen.findByText('Delete the offline model?')).toBeTruthy();
        expect(screen.getByText(/This frees .*46\.9 GB.*\. You'd need to download it again to chat offline\./)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('confirm-ok'));
        await waitFor(() => expect(engine.native.deleteDownload).toHaveBeenCalledTimes(1));
        expect(engine.native.close).not.toHaveBeenCalled();
    });

    it('keeps Load off and names tokenizer.json when it is missing from the top of the folder', async () => {
        const engine = fakeOfflineEngine({ ...READY_FOLDER, hasTokenizer: false }, { download: downloadState('ready') });
        mockNative = engine.native;
        await render(<OfflineModelCard />, { wrapper });
        expect(textOf('offline-folder-problem')).toBe('This folder is missing files the model needs: tokenizer.json.');
        expect(screen.getByTestId('offline-load')).toBeDisabled();
    });

    it('follows the download as the engine moves it', async () => {
        const engine = await show(downloadState('downloading', { receivedBytes: 1_000_000_000 }));
        await act(async () => engine.setDownload(downloadState('downloading', { receivedBytes: 2_500_000_000 })));
        expect(textOf('offline-download-status')).toBe('2.5 GB of 46.9 GB');
        await act(async () => engine.setDownload(downloadState('ready')));
        expect(screen.getByTestId('offline-load')).toBeTruthy();
    });
});

/** Every testID on screen, in render order. */
function testIdsInOrder(): string[] {
    const ids: string[] = [];
    const walk = (node: ReturnType<typeof screen.toJSON>): void => {
        if (!node || typeof node === 'string') return;
        if (Array.isArray(node)) return node.forEach(walk);
        if (typeof node.props.testID === 'string') ids.push(node.props.testID);
        (node.children ?? []).forEach((child) => walk(child as ReturnType<typeof screen.toJSON>));
    };
    walk(screen.toJSON());
    return ids;
}

const COPIED = '/var/mobile/Containers/Data/Application/APP/Documents/Qwen4-35B-A3B-NVFP4';

describeNative('a model folder copied into the app', () => {
    beforeEach(() => useOfflineStore.setState(LARGE_SELECTED, true));
    afterEach(() => {
        mockNative = null;
    });

    it('opens a model an earlier build finished as ready, with no download or copy to offer', async () => {
        const engine = await show(downloadState('ready'), 120_000_000_000, COPIED);
        expect(textOf('offline-download-status')).toBe('Large is ready (46.9 GB).');
        expect(screen.getByTestId('offline-load')).not.toBeDisabled();
        expect(screen.queryByTestId('offline-download')).toBeNull();
        expect(screen.queryByTestId('offline-copied')).toBeNull();
        expect(screen.queryByTestId('offline-copied-how')).toBeNull();
        expect(engine.native.startDownload).not.toHaveBeenCalled();
    });

    it("reopens an earlier build's part-done download paused, its finished files counted, and resumes it", async () => {
        const engine = await show(downloadState('paused', { receivedBytes: 21_600_000_000, filesDone: 5 }));
        expect(textOf('offline-download-status')).toBe('Paused. 21.6 GB of 46.9 GB downloaded.');
        expect(engine.native.startDownload).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('offline-download-resume'));
        expect(engine.native.startDownload).toHaveBeenCalledWith(LARGE.folder, MODEL_PLAN, NOTICE);
        await waitFor(() => expect(textOf('offline-download-status')).toBe('21.6 GB of 46.9 GB'));
    });

    it('fills the bar as the check goes, never full while files are left', async () => {
        await show(downloadState('checking', { receivedBytes: OFFLINE_MODEL.bytes, checked: 12 }));
        const bar = screen.getByRole('progressbar');
        expect(bar.props.accessibilityLabel.replace(ISOLATES, '')).toBe('Checking the downloaded files (12 of 37).');
        expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 32 });
    });

    it('merges a copied folder into a part-done download: found, then checking, then ready', async () => {
        const engine = await show(downloadState('paused', { receivedBytes: 21_600_000_000, filesDone: 5 }), 120_000_000_000, COPIED);
        expect(textOf('offline-copied')).toMatch(/^Qwen4-35B-A3B-NVFP4 is on this phone, copied from your Mac\./);
        expect(screen.getByTestId('offline-download-resume')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('offline-copied-use'));
        expect(engine.native.importCopiedFolder).toHaveBeenCalledWith(LARGE.folder, MODEL_PLAN);
        await waitFor(() => expect(textOf('offline-download-status')).toBe('Checking the copied files (1 of 37).'));
        expect(screen.queryByTestId('offline-copied')).toBeNull();
        await act(async () => engine.setDownload(downloadState('checking', { receivedBytes: OFFLINE_MODEL.bytes, checked: 12 })));
        expect(textOf('offline-download-status')).toBe('Checking the copied files (12 of 37).');
        await act(async () => engine.setDownload(downloadState('ready')));
        expect(textOf('offline-download-status')).toBe('Large is ready (46.9 GB).');
        expect(textOf('offline-copied-ready')).toBe('The copied model folder is in place.');
        expect(screen.getByTestId('offline-load')).not.toBeDisabled();
    });

    it('names a copied file that failed its check while just that file downloads again', async () => {
        const engine = await show(downloadState('none'), 120_000_000_000, COPIED);
        await fireEvent.press(screen.getByTestId('offline-copied-use'));
        await act(async () => engine.setDownload(downloadState('downloading', { receivedBytes: 41_900_000_000, refetching: 'model-00006-of-00011.safetensors' })));
        expect(textOf('offline-download-status')).toBe(
            "model-00006-of-00011.safetensors from the copied folder didn't match, so GAIA is downloading just that file again over Wi\u2011Fi.",
        );
        expect(screen.getByTestId('offline-download-pause')).toBeTruthy();
    });

    it('keeps the copy on offer and says why when the move is refused', async () => {
        const engine = await show(downloadState('paused', { receivedBytes: 1_000_000_000 }), 120_000_000_000, COPIED);
        engine.native.importCopiedFolder.mockRejectedValueOnce(new Error('the model is downloading or being checked; pause it first'));
        await fireEvent.press(screen.getByTestId('offline-copied-use'));
        await waitFor(() => expect(useOfflineStore.getState().error).toBe('the model is downloading or being checked; pause it first'));
        expect(useOfflineStore.getState().models.large.imported).toBe(false);
        expect(screen.getByTestId('offline-copied-use')).toBeTruthy();
    });
});

type Json = NonNullable<ReturnType<typeof screen.toJSON>>;

/** The first background fill at or below the element with this testID: what a button is drawn with. */
function fillOf(testID: string): unknown {
    const fill = (node: Json | string | null | undefined): unknown => {
        if (!node || typeof node === 'string') return undefined;
        if (Array.isArray(node)) return node.map(fill).find((v) => v !== undefined);
        const style = StyleSheet.flatten(node.props.style) as { backgroundColor?: unknown } | undefined;
        return style?.backgroundColor ?? (node.children ?? []).map((c) => fill(c as Json)).find((v) => v !== undefined);
    };
    const find = (node: Json | string | null | undefined): unknown => {
        if (!node || typeof node === 'string') return undefined;
        if (Array.isArray(node)) return node.map(find).find((v) => v !== undefined);
        if (node.props.testID === testID) return fill(node);
        return (node.children ?? []).map((c) => find(c as Json)).find((v) => v !== undefined);
    };
    return find(screen.toJSON());
}

const GIB = 1024 ** 3;

async function showPicker(options: Parameters<typeof fakeOfflineEngine>[1] = {}) {
    const engine = fakeOfflineEngine(READY_FOLDER, options);
    mockNative = engine.native;
    await render(
        <>
            <OfflineModelPicker />
            <OfflineModelCard />
        </>,
        { wrapper },
    );
    return engine;
}

const rowText = (key: 'small' | 'large') => flat(screen.getByTestId(`offline-picker-option-${key}`)).replace(ISOLATES, '');

describeNative('the Small and Large picker', () => {
    beforeEach(() => useOfflineStore.setState(INITIAL, true));
    afterEach(() => {
        mockNative = null;
    });

    it('offers Small and Large, Small selected, with the sizes and what each needs', async () => {
        await showPicker({ download: downloadState('none'), smallDownload: downloadState('none', {}, 'small') });
        expect(rowText('small')).toBe('SmallQwen3.5 2B · 1.3 GB · quick to download, runs on most phones');
        expect(rowText('large')).toBe('LargeQwen4 35B · 46.9 GB · smarter, needs 8 GB of memory');
        expect(screen.getByRole('radio', { name: /^Small\./, checked: true })).toBeTruthy();
        expect(screen.getByRole('radio', { name: /^Large\./, checked: false })).toBeTruthy();
        expect(screen.queryByTestId('offline-picker-option-small-note')).toBeNull();
        expect(screen.queryByTestId('offline-picker-option-large-note')).toBeNull();
        // The card follows Small: its size, and no Large numbers.
        expect(screen.getByText(/Small is .*1\.3 GB.*\. It downloads/)).toBeTruthy();
    });

    it('keeps Large on the list, disabled, with the real numbers, on a 4 GB phone, and picks nothing for the person', async () => {
        await showPicker({ download: downloadState('none'), smallDownload: downloadState('none', {}, 'small'), physical: 4 * GIB, available: 3_100_000_000 });
        expect(screen.getByTestId('offline-picker-option-large')).toBeDisabled();
        expect(flat(screen.getByTestId('offline-picker-option-large-note')).replace(ISOLATES, '')).toBe('Needs 8 GB of memory; this phone has 4 GB.');
        await fireEvent.press(screen.getByTestId('offline-picker-option-large'));
        expect(useOfflineStore.getState().selected).toBe('small');
        expect(screen.getByTestId('offline-picker-option-small')).not.toBeDisabled();
    });

    it('keeps Large on the list, disabled, when 10.2 GB is free, with what it needs and what the phone has', async () => {
        await showPicker({ download: downloadState('none'), smallDownload: downloadState('none', {}, 'small'), free: 10_200_000_000 });
        expect(screen.getByTestId('offline-picker-option-large')).toBeDisabled();
        expect(flat(screen.getByTestId('offline-picker-option-large-note')).replace(ISOLATES, '')).toBe('Needs 48.9 GB free; this phone has 10.2 GB.');
        expect(screen.getByTestId('offline-picker-option-small')).not.toBeDisabled();
        expect(useOfflineStore.getState().selected).toBe('small');
    });

    it('refuses Small, loudly and in place, when iOS lets the app allocate under 2 GB or storage is short', async () => {
        await showPicker({ smallDownload: downloadState('none', {}, 'small'), download: downloadState('none'), available: 1_700_000_000 });
        expect(flat(screen.getByTestId('offline-picker-option-small-note')).replace(ISOLATES, '')).toBe('Needs about 2 GB of free memory; this phone has 1.7 GB available.');
        expect(screen.getByTestId('offline-download')).toBeDisabled();
        expect(textOf('offline-fit')).toBe('Needs about 2 GB of free memory; this phone has 1.7 GB available.');
        // Never switched to Large, which would fit this phone's memory.
        expect(useOfflineStore.getState().selected).toBe('small');
    });

    it('says what Small needs for storage: its size plus the 2 GB margin', async () => {
        await showPicker({ smallDownload: downloadState('none', {}, 'small'), download: downloadState('none'), free: 3_000_000_000 });
        expect(flat(screen.getByTestId('offline-picker-option-small-note')).replace(ISOLATES, '')).toBe('Needs 3.3 GB free; this phone has 3.0 GB.');
        expect(screen.getByTestId('offline-download')).toBeDisabled();
    });

    it('moves the card to the row picked, and back, keeping each model\'s own state', async () => {
        await showPicker({ smallDownload: downloadState('downloading', { receivedBytes: 700_000_000 }, 'small'), download: downloadState('ready') });
        expect(textOf('offline-download-status')).toBe('700 MB of 1.3 GB');
        expect(screen.queryByTestId('offline-load')).toBeNull();
        await fireEvent.press(screen.getByTestId('offline-picker-option-large'));
        expect(textOf('offline-download-status')).toBe('Large is ready (46.9 GB).');
        expect(screen.getByTestId('offline-load')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('offline-picker-option-small'));
        expect(textOf('offline-download-status')).toBe('700 MB of 1.3 GB');
        expect(screen.getByTestId('offline-download-pause')).toBeTruthy();
    });

    it('marks a row whose model is on the phone Downloaded, selected or not, and a refusal wins over it', async () => {
        await showPicker({ download: downloadState('ready'), smallDownload: downloadState('none', {}, 'small') });
        expect(flat(screen.getByTestId('offline-picker-option-large-note'))).toBe('Downloaded');
        expect(screen.queryByTestId('offline-picker-option-small-note')).toBeNull();
        expect(useOfflineStore.getState().selected).toBe('small');
        expect(screen.getByTestId('offline-download')).toBeTruthy();
        expect(screen.queryByTestId('offline-load')).toBeNull();
    });

    it('says a Ready model by name, and marks the selected one Downloaded too', async () => {
        await showPicker({ smallDownload: downloadState('ready', {}, 'small'), download: downloadState('none') });
        expect(flat(screen.getByTestId('offline-picker-option-small-note'))).toBe('Downloaded');
        expect(screen.queryByTestId('offline-picker-option-large-note')).toBeNull();
    });

    it('lets a refusal win over Downloaded on a Ready Large the phone can no longer hold', async () => {
        await showPicker({ download: downloadState('ready'), smallDownload: downloadState('none', {}, 'small'), physical: 4 * GIB });
        expect(flat(screen.getByTestId('offline-picker-option-large-note')).replace(ISOLATES, '')).toBe('Needs 8 GB of memory; this phone has 4 GB.');
    });

    it('says a one-file Small model is ready without a file count', async () => {
        await showPicker({ smallDownload: downloadState('ready', {}, 'small') });
        expect(textOf('offline-download-status')).toBe('Small is ready (1.3 GB).');
        expect(screen.getByTestId('offline-load')).not.toBeDisabled();
    });

    it('names a folder with no GGUF for Small, and keeps Load off', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { smallDownload: downloadState('ready', {}, 'small') });
        engine.native.modelStatus.mockImplementation((path: string) => ({ ...READY_FOLDER, ggufs: 0, path }));
        mockNative = engine.native;
        await render(<OfflineModelCard />, { wrapper });
        expect(textOf('offline-folder-problem')).toBe('This folder is missing files the model needs: *.gguf.');
        expect(screen.getByTestId('offline-load')).toBeDisabled();
    });
});

describeNative('Download first, the copied folder below it', () => {
    beforeEach(() => useOfflineStore.setState({ ...INITIAL, selected: 'large' }, true));
    afterEach(() => {
        mockNative = null;
    });

    it('draws Download, Resume, Retry and Load as the primary action, and the copy button as the secondary one', async () => {
        await show(downloadState('none'), 120_000_000_000, COPIED);
        const primary = fillOf('offline-download');
        expect(primary).toBeDefined();
        expect(fillOf('offline-copied-use')).not.toBe(primary);
        await screen.unmount();

        await show(downloadState('paused', { receivedBytes: 1_000_000_000 }));
        expect(fillOf('offline-download-resume')).toBe(primary);
        await screen.unmount();

        await show(downloadState('stopped', { receivedBytes: 1_000_000_000, error: 'The network connection was lost.' }));
        expect(fillOf('offline-download-retry')).toBe(primary);
        await screen.unmount();

        await show(downloadState('ready'));
        expect(fillOf('offline-load')).toBe(primary);
    });

    it('puts the copied-folder button below Download, and only when a copy is found', async () => {
        await show(downloadState('none'), 120_000_000_000, COPIED);
        const order = testIdsInOrder();
        expect(order.indexOf('offline-download')).toBeGreaterThanOrEqual(0);
        expect(order.indexOf('offline-copied-use')).toBeGreaterThan(order.indexOf('offline-download'));
        await screen.unmount();

        await show(downloadState('paused', { receivedBytes: 1_000_000_000 }), 120_000_000_000, COPIED);
        const paused = testIdsInOrder();
        expect(paused.indexOf('offline-copied-use')).toBeGreaterThan(paused.indexOf('offline-download-resume'));
    });

    it.each<[string, OfflineDownloadState]>([
        ['nothing downloaded', downloadState('none')],
        ['paused', downloadState('paused', { receivedBytes: 1_000_000_000 })],
        ['stopped', downloadState('stopped', { receivedBytes: 1_000_000_000, error: 'x' })],
    ])('tells nobody to look for a folder or use Finder while %s, and offers no copy when none is there', async (_name, state) => {
        await show(state);
        expect(screen.queryByTestId('offline-copied')).toBeNull();
        expect(screen.queryByTestId('offline-copied-use')).toBeNull();
        expect(screen.queryByTestId('offline-copied-look')).toBeNull();
        expect(screen.queryByText(/Finder|cable|Look for the copied folder|USB/)).toBeNull();
    });

    it('says nothing of Finder or a cable even when a copy is found', async () => {
        await show(downloadState('none'), 120_000_000_000, COPIED);
        expect(screen.queryByText(/Finder|cable|USB/)).toBeNull();
    });
});

describeNative('a download that outlives the screen', () => {
    beforeEach(() => useOfflineStore.setState(LARGE_SELECTED, true));
    afterEach(() => {
        mockNative = null;
    });

    it('keeps going and keeps its progress while the screen is gone, and shows it on return', async () => {
        const engine = await show(downloadState('downloading', { receivedBytes: 12_400_000_000 }));
        expect(textOf('offline-download-status')).toBe('12.4 GB of 46.9 GB');
        await screen.unmount();
        engine.setDownload(downloadState('downloading', { receivedBytes: 20_000_000_000 }));
        expect(useOfflineStore.getState().models.large.download?.receivedBytes).toBe(20_000_000_000);
        expect(engine.native.pauseDownload).not.toHaveBeenCalled();
        await render(<OfflineModelCard />, { wrapper });
        expect(textOf('offline-download-status')).toBe('20.0 GB of 46.9 GB');
    });

    it('says the download goes on in the background, and that a notification will say when it ends', async () => {
        await show(downloadState('downloading', { receivedBytes: 12_400_000_000 }));
        await waitFor(() =>
            expect(textOf('offline-download-background')).toBe("You can switch apps or lock your phone. The download keeps going, and you'll get a notification when it's done."),
        );
    });

    it('says so when notifications are off, and the download still runs', async () => {
        setOfflineNotifier(fakeNotifier({ state: 'off' }));
        const engine = await show(downloadState('none'));
        await fireEvent.press(screen.getByTestId('offline-download'));
        await waitFor(() =>
            expect(textOf('offline-download-background')).toBe(
                "You can switch apps or lock your phone. The download keeps going, but notifications are off for GAIA, so check back here to see when it's done.",
            ),
        );
        expect(engine.native.startDownload).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('offline-download-pause')).toBeTruthy();
    });

    it('turns a stall into a warning with Retry, which starts the download again', async () => {
        const engine = await show(downloadState('downloading', { receivedBytes: 12_400_000_000 }));
        await act(async () => useOfflineStore.getState().checkStalls(Date.now() + STALL_MS));
        expect(textOf('offline-download-status')).toBe('Nothing has arrived for over a minute. Retry picks up where it left off.');
        expect(screen.queryByTestId('offline-download-pause')).toBeNull();
        await fireEvent.press(screen.getByTestId('offline-download-retry'));
        expect(engine.native.pauseDownload).toHaveBeenCalledWith(LARGE.folder);
        expect(engine.native.startDownload).toHaveBeenCalledWith(LARGE.folder, MODEL_PLAN, NOTICE);
        await waitFor(() => expect(textOf('offline-download-status')).toBe('12.4 GB of 46.9 GB'));
        expect(screen.getByTestId('offline-download-pause')).toBeTruthy();
    });

    it('turns a failure into Retry, which picks the download up again', async () => {
        const engine = await show(downloadState('downloading', { receivedBytes: 12_400_000_000 }));
        await act(async () => engine.setDownload(downloadState('stopped', { receivedBytes: 12_400_000_000, error: 'The network connection was lost.' })));
        expect(textOf('offline-download-status')).toBe('The download stopped: The network connection was lost. Retry picks up where it left off.');
        await fireEvent.press(screen.getByTestId('offline-download-retry'));
        expect(engine.native.startDownload).toHaveBeenCalledWith(LARGE.folder, MODEL_PLAN, NOTICE);
        await waitFor(() => expect(textOf('offline-download-status')).toBe('12.4 GB of 46.9 GB'));
    });

    it('posts the finished notification the card handed over when the download is ready', async () => {
        const engine = await show(downloadState('none'));
        await fireEvent.press(screen.getByTestId('offline-download'));
        await act(async () => engine.setDownload(downloadState('checking', { receivedBytes: OFFLINE_MODEL.bytes })));
        await act(async () => engine.setDownload(downloadState('ready')));
        expect(engine.posted().map((n) => n.title)).toEqual(['Offline model downloaded']);
        expect(textOf('offline-download-status')).toBe('Large is ready (46.9 GB).');
    });
});

describeNative('with the Small model turned off (SMALL_MODEL_OFFERED)', () => {
    beforeEach(() => {
        setSmallModelOfferedForTests(false);
        useOfflineStore.setState({ ...INITIAL, selected: 'large' }, true);
    });
    afterEach(() => {
        stopFollowingDownloads();
        mockNative = null;
    });

    it('offers Large alone, and says nothing about Small to a phone that never had it', async () => {
        await showPicker({ download: downloadState('none'), smallDownload: downloadState('none', {}, 'small') });
        expect(screen.queryByTestId('offline-picker-option-small')).toBeNull();
        expect(screen.getByRole('radio', { name: /^Large\./, checked: true })).toBeTruthy();
        expect(screen.queryByTestId('offline-small-withdrawn')).toBeNull();
    });

    it('tells a phone that has Small why it is off, keeps the download unused, and deletes it only once asked', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { download: downloadState('none'), smallDownload: downloadState('ready', {}, 'small') });
        mockNative = engine.native;
        await render(
            <>
                <OfflineModelPicker />
                <SmallWithdrawnNotice manage />
                <OfflineModelCard manage />
            </>,
            { wrapper },
        );
        expect(textOf('offline-small-withdrawn')).toContain("Qwen3.5 2B is off for now: it didn't pass GAIA's quality checks on phones. Its download (1.3 GB) stays on this phone, unused, until you delete it.");
        expect(screen.queryByTestId('offline-picker-option-small')).toBeNull();
        await fireEvent.press(screen.getByText('Delete'));
        expect(await screen.findByText('Delete the offline model?')).toBeTruthy();
        expect(engine.native.deleteDownload).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('confirm-ok'));
        await waitFor(() => expect(engine.native.deleteDownload).toHaveBeenCalledWith('Qwen3.5-2B-UD-Q4_K_XL'));
    });

    it('says where to delete it, with no button, where the notice can’t manage the download', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { smallDownload: downloadState('paused', { receivedBytes: 500_000_000 }, 'small') });
        mockNative = engine.native;
        await render(<SmallWithdrawnNotice />, { wrapper });
        await act(async () => useOfflineStore.getState().followDownloads());
        expect(textOf('offline-small-withdrawn')).toMatch(/Its download \(\d.* MB\) stays on this phone/);
        expect(textOf('offline-small-withdrawn')).toContain('To free the space, open Settings › Models › Run mode and delete it there.');
        expect(screen.queryByText('Delete')).toBeNull();
    });
});
