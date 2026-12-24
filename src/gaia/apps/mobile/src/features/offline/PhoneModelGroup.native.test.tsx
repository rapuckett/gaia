// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { downloadState, fakeNotifier, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { ThemeProvider } from '@/ui';

import { PhoneModelGroup } from './PhoneModelGroup';
import { setOfflineNotifier, stopFollowingDownloads, useOfflineStore } from './offlineStore';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const INITIAL = { ...useOfflineStore.getState(), selected: 'small' as const };
const ISOLATES = /[⁦-⁩]/g;
const GIB = 1024 ** 3;

function wrapper({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>{children}</ThemeProvider>
        </SafeAreaProvider>
    );
}

type Node = ReturnType<typeof screen.getByTestId> | string;
const flat = (node: Node): string => (typeof node === 'string' ? node : node.children.map(flat).join(''));
// The facts are hidden from screen readers inside a row that reads them.
const textOf = (testID: string) => flat(screen.getByTestId(testID, { includeHiddenElements: true })).replace(ISOLATES, '');

async function show(options: Parameters<typeof fakeOfflineEngine>[1], props: { current?: 'small' | 'large' | null; early?: boolean } = {}) {
    const engine = fakeOfflineEngine(READY_FOLDER, options);
    mockNative = engine.native;
    const onChoose = jest.fn();
    await render(<PhoneModelGroup current={props.current ?? null} onChoose={onChoose} early={props.early} />, { wrapper });
    return { engine, onChoose };
}

describeNative('the model sheet\'s "On this phone" group', () => {
    beforeEach(() => {
        useOfflineStore.setState(INITIAL, true);
        setOfflineNotifier(fakeNotifier());
    });
    afterEach(() => {
        stopFollowingDownloads();
        setOfflineNotifier(null);
        mockNative = null;
    });

    it('chooses a downloaded model in one tap', async () => {
        const { onChoose } = await show({ smallDownload: downloadState('ready', {}, 'small'), download: downloadState('ready') });
        expect(textOf('phone-model-meta-small')).toBe('Downloaded');
        await fireEvent.press(screen.getByTestId('phone-model-row-small'));
        expect(onChoose).toHaveBeenCalledWith('small');
    });

    it('shows a running download with its percent, the Wi-Fi rule and Pause, and pauses it', async () => {
        const { engine, onChoose } = await show({
            smallDownload: downloadState('none', {}, 'small'),
            download: downloadState('downloading', { receivedBytes: Math.round(downloadState('ready').totalBytes * 0.42) }),
        });
        expect(textOf('phone-model-meta-large')).toBe('Downloading 42% · Wi-Fi only');
        await fireEvent.press(screen.getByTestId('phone-model-pause-large'));
        expect(engine.native.pauseDownload).toHaveBeenCalledWith('Qwen4-35B-A3B-NVFP4');
        await fireEvent.press(screen.getByTestId('phone-model-row-large'));
        expect(onChoose).not.toHaveBeenCalled();
        expect(textOf('phone-model-hint-large')).toBe('Download Qwen4 35B first.');
    });

    it('offers Download for a model that fits but is not here, and says so when its row is tapped', async () => {
        const { engine, onChoose } = await show({ smallDownload: downloadState('none', {}, 'small'), download: downloadState('none') });
        expect(screen.queryByTestId('phone-model-meta-small')).toBeNull();
        expect(textOf('phone-model-facts-small')).toBe('•Download:1.3 GB•Memory:needs 2 GB free');
        expect(textOf('phone-model-facts-large')).toBe('•Download:46.9 GB•Memory:needs an 8 GB phone');
        await fireEvent.press(screen.getByTestId('phone-model-row-small'));
        expect(onChoose).not.toHaveBeenCalled();
        expect(textOf('phone-model-hint-small')).toBe('Download Qwen3.5 2B first.');
        await fireEvent.press(screen.getByTestId('phone-model-download-small'));
        expect(engine.native.startDownload).toHaveBeenCalledWith('Qwen3.5-2B-UD-Q4_K_XL', expect.anything(), expect.anything());
    });

    it('lists a model this phone cannot hold, disabled, with the reason in numbers', async () => {
        const { onChoose } = await show({ physical: 4 * GIB, smallDownload: downloadState('none', {}, 'small'), download: downloadState('none') });
        expect(textOf('phone-model-meta-large')).toBe('Needs 8 GB of memory; this phone has 4 GB.');
        expect(screen.queryByTestId('phone-model-download-large')).toBeNull();
        expect(screen.getByTestId('phone-model-row-large')).toBeDisabled();
        await fireEvent.press(screen.getByTestId('phone-model-row-large'));
        expect(onChoose).not.toHaveBeenCalled();
    });

    it('says the phone has no memory for any on-device model, and still lists them', async () => {
        await show({ physical: 4 * GIB, available: 1_000_000_000, smallDownload: downloadState('none', {}, 'small'), download: downloadState('none') });
        expect(textOf('phone-model-none-fit')).toBe("This phone doesn't have the memory for an on-device model.");
        expect(screen.getByTestId('phone-model-row-small')).toBeDisabled();
        expect(screen.getByTestId('phone-model-row-large')).toBeDisabled();
    });

    it('tags Small "Experimental" with its note, Large with nothing, and says Early in the lede unless the flag is off', async () => {
        await show({ smallDownload: downloadState('ready', {}, 'small') });
        expect(screen.getAllByText('Experimental')).toHaveLength(1);
        expect(textOf('phone-model-note-small')).toBe('Smaller, but makes more mistakes than Qwen4 35B. Check important answers.');
        expect(screen.queryByTestId('phone-model-note-large')).toBeNull();
        expect(screen.queryByText('Early')).toBeNull();
        expect(screen.getByTestId('phone-model-row-large').props.accessibilityLabel).not.toContain('Early');
        expect(textOf('phone-model-early-lede')).toBe("Early: answers can be slower or less reliable than on your PC while it's being tested.");
        stopFollowingDownloads();
        await show({ smallDownload: downloadState('ready', {}, 'small') }, { early: false });
        expect(screen.queryByTestId('phone-model-early-lede')).toBeNull();
    });

    it('marks the model the chat runs on', async () => {
        await show({ smallDownload: downloadState('ready', {}, 'small') }, { current: 'small' });
        expect(screen.getByTestId('phone-model-row-small').props.accessibilityState).toMatchObject({ selected: true });
    });
});
