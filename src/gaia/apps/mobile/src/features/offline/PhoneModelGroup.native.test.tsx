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
import { OFFLINE_MODEL_KEYS, setSmallModelOfferedForTests } from './modelFiles';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
// These cover the Small model as offered; the flag-off tests turn it back off.
const INITIAL = { ...useOfflineStore.getState(), selected: 'small' as const };
beforeEach(() => setSmallModelOfferedForTests(true));
afterEach(() => setSmallModelOfferedForTests());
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
const textOf = (testID: string) => flat(screen.getByTestId(testID)).replace(ISOLATES, '').replace(/\u00A0›/g, ' ›');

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
        expect(textOf('phone-model-meta-small')).toBe('On this phone · 1.3 GB');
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
        expect(textOf('phone-model-meta-small')).toBe('1.3 GB · not downloaded');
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

    it('says once that the phone has no memory for any on-device model, without listing each', async () => {
        await show({ physical: 4 * GIB, available: 1_000_000_000, smallDownload: downloadState('none', {}, 'small'), download: downloadState('none') });
        expect(textOf('phone-model-none-fit')).toBe("This phone doesn't have the memory for an on-device model.");
        expect(screen.queryByTestId('phone-model-row-small')).toBeNull();
        expect(screen.queryByTestId('phone-model-row-large')).toBeNull();
    });

    it('keeps the rows where a model that no longer fits has a download', async () => {
        await show({ physical: 4 * GIB, available: 1_000_000_000, smallDownload: downloadState('none', {}, 'small'), download: downloadState('paused') });
        expect(screen.getByTestId('phone-model-row-large')).toBeTruthy();
    });

    it('tags every row "Early" with its spoken meaning, adds the Early line, and drops both with the flag off', async () => {
        await show({ smallDownload: downloadState('ready', {}, 'small') });
        expect(screen.getAllByText('Early')).toHaveLength(2);
        expect(screen.getAllByLabelText('Early: still being tested on phones').length).toBeGreaterThanOrEqual(2);
        expect(textOf('phone-model-early-lede')).toBe("Early: answers can be slower or less reliable than on your PC while it's being tested.");
        stopFollowingDownloads();
        await show({ smallDownload: downloadState('ready', {}, 'small') }, { early: false });
        expect(screen.queryAllByText('Early')).toHaveLength(0);
        expect(screen.queryByTestId('phone-model-early-lede')).toBeNull();
    });

    it('marks the model the chat runs on', async () => {
        await show({ smallDownload: downloadState('ready', {}, 'small') }, { current: 'small' });
        expect(screen.getByTestId('phone-model-row-small').props.accessibilityState).toMatchObject({ selected: true });
    });
});

describeNative('the "On this phone" group with the Small model turned off (SMALL_MODEL_OFFERED)', () => {
    beforeEach(() => {
        setSmallModelOfferedForTests(false);
        useOfflineStore.setState({ ...INITIAL, selected: 'large' }, true);
        setOfflineNotifier(fakeNotifier());
    });
    afterEach(() => {
        stopFollowingDownloads();
        setOfflineNotifier(null);
        mockNative = null;
    });

    it('lists Large alone, and tells a phone with Small why it is gone and where to delete it', async () => {
        await show({ smallDownload: downloadState('ready', {}, 'small'), download: downloadState('ready') });
        expect(screen.queryByTestId('phone-model-row-small')).toBeNull();
        expect(screen.getByTestId('phone-model-row-large')).toBeTruthy();
        expect(textOf('offline-small-withdrawn')).toContain("Qwen3.5 2B is off for now: it didn't pass GAIA's quality checks on phones.");
        expect(textOf('offline-small-withdrawn')).toContain('open Settings › Models › Run mode and delete it there.');
    });

    it('lists every model, Small included, where the eval runner asks for all of them', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { smallDownload: downloadState('ready', {}, 'small'), download: downloadState('none') });
        mockNative = engine.native;
        const onChoose = jest.fn();
        await render(<PhoneModelGroup current="large" onChoose={onChoose} keys={OFFLINE_MODEL_KEYS} />, { wrapper });
        await fireEvent.press(screen.getByTestId('phone-model-row-small'));
        expect(onChoose).toHaveBeenCalledWith('small');
        expect(screen.queryByTestId('offline-small-withdrawn')).toBeNull();
    });
});
