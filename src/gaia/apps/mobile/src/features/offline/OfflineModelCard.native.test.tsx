// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { downloadState, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import type { OfflineDownloadState } from '../../../optional-modules/gaia-offline-engine';
import { OFFLINE_MODEL, SPACE_MARGIN_BYTES } from './engineConfig';
import { MODEL_PLAN } from './modelFiles';
import { OfflineModelCard } from './OfflineModelCard';
import { useOfflineStore } from './offlineStore';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const INITIAL = useOfflineStore.getState();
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
    return flat(screen.getByTestId(testID)).replace(ISOLATES, '');
}

async function show(download: OfflineDownloadState, free = 120_000_000_000, copied: string | null = null) {
    const engine = fakeOfflineEngine(READY_FOLDER, { download, free, copied });
    mockNative = engine.native;
    await render(<OfflineModelCard />, { wrapper });
    return engine;
}

describeNative('offline model card', () => {
    beforeEach(() => useOfflineStore.setState(INITIAL, true));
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
        expect(screen.getByText(/The offline model is .*46\.9 GB.*\. It downloads over Wi\u2011Fi only/)).toBeTruthy();
        expect(textOf('offline-space')).toBe('This phone has 120.0 GB free.');
        await fireEvent.press(screen.getByTestId('offline-download'));
        expect(engine.native.startDownload).toHaveBeenCalledWith(MODEL_PLAN);
        await waitFor(() => expect(screen.getByTestId('offline-download-pause')).toBeTruthy());
    });

    it.each<[string, OfflineDownloadState, string, 'pause' | 'resume' | 'none']>([
        ['downloading', downloadState('downloading', { receivedBytes: 12_400_000_000 }), '12.4 GB of 46.9 GB', 'pause'],
        ['waiting for Wi-Fi', downloadState('waitingWifi', { receivedBytes: 12_400_000_000 }), 'Paused until this phone is on Wi\u2011Fi.', 'none'],
        ['paused', downloadState('paused', { receivedBytes: 12_400_000_000 }), 'Paused. 12.4 GB of 46.9 GB downloaded.', 'resume'],
        ['checking', downloadState('checking', { receivedBytes: OFFLINE_MODEL.bytes, checked: 3 }), 'Checking the downloaded files (3 of 37).', 'none'],
        [
            'stopped',
            downloadState('stopped', { receivedBytes: 12_400_000_000, error: 'The network connection was lost.' }),
            'The download stopped: The network connection was lost. Resume picks up where it left off.',
            'resume',
        ],
        [
            'fetching a file again',
            downloadState('downloading', { receivedBytes: 30_000_000_000, refetching: 'model-00006-of-00011.safetensors' }),
            "Downloading model-00006-of-00011.safetensors again: it didn't match.",
            'pause',
        ],
        ['ready', downloadState('ready'), 'Ready: 37 files, 46.9 GB.', 'none'],
    ])('says where it stands while %s', async (_name, state, line, action) => {
        await show(state);
        expect(textOf('offline-download-status')).toBe(line);
        expect(!!screen.queryByTestId('offline-download-pause')).toBe(action === 'pause');
        expect(!!screen.queryByTestId('offline-download-resume')).toBe(action === 'resume');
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

    it('reopens paused after a restart and waits for Resume', async () => {
        const engine = await show(downloadState('paused', { receivedBytes: 12_400_000_000 }));
        expect(textOf('offline-download-status')).toBe('Paused. 12.4 GB of 46.9 GB downloaded.');
        expect(engine.native.startDownload).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('offline-download-resume'));
        expect(engine.native.startDownload).toHaveBeenCalledWith(MODEL_PLAN);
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

describeNative('a model folder copied over USB', () => {
    beforeEach(() => useOfflineStore.setState(INITIAL, true));
    afterEach(() => {
        mockNative = null;
    });

    it('opens a model an earlier build finished as ready, with no download or copy to offer', async () => {
        const engine = await show(downloadState('ready'), 120_000_000_000, COPIED);
        expect(textOf('offline-download-status')).toBe('Ready: 37 files, 46.9 GB.');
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
        expect(engine.native.startDownload).toHaveBeenCalledWith(MODEL_PLAN);
        await waitFor(() => expect(textOf('offline-download-status')).toBe('21.6 GB of 46.9 GB'));
    });

    it('puts the copied folder above Download when one is found, with Download below as the other way', async () => {
        await show(downloadState('none'), 120_000_000_000, COPIED);
        const order = testIdsInOrder();
        expect(order.indexOf('offline-copied-use')).toBeGreaterThanOrEqual(0);
        expect(order.indexOf('offline-copied-use')).toBeLessThan(order.indexOf('offline-download'));
    });

    it('fills the bar as the check goes, never full while files are left', async () => {
        await show(downloadState('checking', { receivedBytes: OFFLINE_MODEL.bytes, checked: 12 }));
        const bar = screen.getByRole('progressbar');
        expect(bar.props.accessibilityLabel.replace(ISOLATES, '')).toBe('Checking the downloaded files (12 of 37).');
        expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 32 });
    });

    it('says how to copy the folder, and that it is not there yet after looking', async () => {
        const engine = await show(downloadState('none'));
        expect(textOf('offline-copied-how')).toMatch(/drag the Qwen4-35B-A3B-NVFP4 folder onto GAIA/);
        expect(screen.queryByTestId('offline-copied-not-yet')).toBeNull();
        await fireEvent.press(screen.getByTestId('offline-copied-look'));
        expect(textOf('offline-copied-not-yet')).toBe("GAIA doesn't see Qwen4-35B-A3B-NVFP4 yet. Wait until Finder finishes copying, then look again.");
        expect(engine.native.copiedModelFolder).toHaveBeenCalled();
    });

    it('merges a copied folder into a part-done download: found, then checking, then ready', async () => {
        const engine = await show(downloadState('paused', { receivedBytes: 21_600_000_000, filesDone: 5 }), 120_000_000_000, COPIED);
        expect(textOf('offline-copied')).toMatch(/^Qwen4-35B-A3B-NVFP4 is on this phone, copied from your Mac\./);
        expect(screen.getByTestId('offline-download-resume')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('offline-copied-use'));
        expect(engine.native.importCopiedFolder).toHaveBeenCalledWith(MODEL_PLAN);
        await waitFor(() => expect(textOf('offline-download-status')).toBe('Checking the copied files (1 of 37).'));
        expect(screen.queryByTestId('offline-copied')).toBeNull();
        await act(async () => engine.setDownload(downloadState('checking', { receivedBytes: OFFLINE_MODEL.bytes, checked: 12 })));
        expect(textOf('offline-download-status')).toBe('Checking the copied files (12 of 37).');
        await act(async () => engine.setDownload(downloadState('ready')));
        expect(textOf('offline-download-status')).toBe('Ready: 37 files, 46.9 GB.');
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
        expect(useOfflineStore.getState().imported).toBe(false);
        expect(screen.getByTestId('offline-copied-use')).toBeTruthy();
    });
});
