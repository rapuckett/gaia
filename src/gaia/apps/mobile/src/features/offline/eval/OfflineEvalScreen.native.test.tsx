// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import OfflineEvalGalleryRoute from '@/app/dev/offline-eval';
import { sheetStore } from '@/ui/overlays/sheetStore';
import { enMessages } from '@webui/i18n/locales/en';

import { offlineEngineAvailable } from '../offlineStore';
import { OFFLINE_EVAL_SCENES } from './devScenes';
import { evalTiming, useOfflineEvalStore } from './evalRunner';

jest.mock('../../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => null }));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: jest.fn(async () => undefined), deactivateKeepAwake: jest.fn(async () => undefined) }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-file-system', () => ({
    Paths: { cache: 'file:///cache' },
    File: class {
        uri: string;
        exists = false;
        constructor(dir: string, name: string) {
            this.uri = `${dir}/${name}`;
        }
        create() {
            this.exists = true;
        }
        write() {}
        delete() {
            this.exists = false;
        }
    },
}));
const mockBuild = { number: '45' as string | null, commit: '0123456789abcdef0123456789abcdef01234567' as string | null };
jest.mock('expo-application', () => ({
    get nativeApplicationVersion() {
        return '0.1.0';
    },
    get nativeBuildVersion() {
        return mockBuild.number;
    },
}));
jest.mock('expo-constants', () => ({
    __esModule: true,
    default: {
        get expoConfig() {
            return { version: '0.1.0', extra: mockBuild.commit ? { offlineEval: { commit: mockBuild.commit } } : {} };
        },
    },
}));
jest.mock('expo-device', () => ({ modelId: 'iPhone17,2', modelName: 'iPhone 16 Pro Max', osVersion: '26.1', totalMemory: 8 * 1024 ** 3 }));
let mockState: string | undefined;
jest.mock('expo-router', () => ({
    Redirect: () => null,
    useLocalSearchParams: () => ({ state: mockState }),
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const ISOLATES = /[⁦-⁩]/g;

type Node = typeof screen.root | string;
const strings = (node: Node): string[] => (typeof node === 'string' ? [node] : (node?.children.flatMap(strings) ?? []));
const shown = () => strings(screen.root).join('\n').replace(ISOLATES, '');

const mount = () =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <OfflineEvalGalleryRoute />
        </SafeAreaProvider>,
    );

/** The words each scene is for, once the screen has read its saved run. */
const SAYS: Record<string, RegExp> = {
    before: /^Start eval$/,
    'before-chat-open': /^End the chat and start$/,
    'before-checks': /^Low Power Mode off \(required\): it's on\. The eval waits until you turn it off, because it changes the timings\.$/,
    'before-not-downloaded': /^Small \(Qwen3\.5 2B\) isn't on this phone yet\. Download it under Change model\.$/,
    'before-large': /^Model: Large \(Qwen4 35B\)$/,
    resume: /^Resume \(12 of 21 done\)$/,
    starting: /^Loading Small \(Qwen3\.5 2B\) for the eval…$/,
    running: /^Task 8 of 21 · turn 2 of 5$/,
    'running-unplugged': /^The phone isn't plugged in\. Plug it in for a long run; the eval pauses if the battery gets low\.$/,
    'paused-thermal': /^Paused: the phone is too warm\. It goes on by itself when it cools down\.$/,
    'paused-battery': /^Paused: battery is below 20%\. Plug the phone in to go on\.$/,
    'paused-low-power': /^Paused: turn off Low Power Mode to go on\. It changes the timings\.$/,
    interrupted: /^Task 8 was interrupted when GAIA left the screen\. It runs again from the start\.$/,
    done: /^Done: 21 tasks · 2 couldn't finish$/,
    'done-clean': /^Done: 21 tasks$/,
    'error-load': /^The model didn't load: ModelLoadFailed$/,
};

const SCREEN_FILES = ['OfflineEvalScreen.tsx', 'OfflineEvalRow.tsx'];

describe('the offline eval copy', () => {
    it('has every key the runner screens use in the English catalog', () => {
        const used = SCREEN_FILES.flatMap((file) => readFileSync(resolve(__dirname, file), 'utf8').match(/'mobileApp\.dev\.offlineEval\.[A-Za-z.]+'/g) ?? []).map((k) => k.slice(1, -1));
        expect(used.length).toBeGreaterThan(30);
        expect(used.filter((key) => !(key in enMessages))).toEqual([]);
        // The task count is always {n}, never a number written into the copy.
        const copy = Object.entries(enMessages).filter(([key]) => key.startsWith('mobileApp.dev.offlineEval.'));
        expect(copy.filter(([, text]) => /\b2[01]\b/.test(text))).toEqual([]);
    });
});

describeNative('/dev/offline-eval', () => {
    beforeAll(() => {
        evalTiming.pollMs = 20;
    });
    beforeEach(async () => {
        sheetStore.reset();
        mockBuild.number = '45';
        mockBuild.commit = '0123456789abcdef0123456789abcdef01234567';
        await AsyncStorage.clear();
        jest.clearAllMocks();
    });

    it('has a check for every scene', () => {
        expect(Object.keys(SAYS).sort()).toEqual(Object.keys(OFFLINE_EVAL_SCENES).sort());
    });

    it.each(Object.keys(OFFLINE_EVAL_SCENES))('renders the %s scene on the fake engine', async (name) => {
        mockState = name;
        const { unmount } = await mount();
        await waitFor(() => expect(shown()).toMatch(new RegExp(SAYS[name]!.source, 'm')), { timeout: 8000 });
        await unmount();
        expect(offlineEngineAvailable()).toBe(false);
    }, 15000);

    it('Change model lists the Small model even while the picker hides it, and the eval runs what is chosen', async () => {
        mockState = 'before-large';
        const { unmount } = await mount();
        await waitFor(() => screen.getByTestId('offline-eval-change-model'), { timeout: 8000 });
        await fireEvent.press(screen.getByTestId('offline-eval-change-model'));
        await fireEvent.press(await screen.findByTestId('phone-model-row-small'));
        await waitFor(() => expect(shown()).toMatch(/^Model: Small \(Qwen3\.5 2B\)$/m));
        await unmount();
    }, 30000);

    it('Start runs the eval with progress on screen, and Stop asks first, then saves where it got to', async () => {
        mockState = 'before';
        const { unmount } = await mount();
        await waitFor(() => screen.getByTestId('offline-eval-start'), { timeout: 8000 });
        await fireEvent.press(screen.getByTestId('offline-eval-start'));
        await waitFor(() => expect(shown()).toMatch(/^Task 1 of 21 · turn 1 of 2$/m), { timeout: 8000 });
        expect(shown()).toMatch(/^The screen stays on while the eval runs\.$/m);
        await fireEvent.press(screen.getByTestId('offline-eval-stop'));
        await waitFor(() => expect(shown()).toMatch(/^Progress is saved; you can resume later\.$/m));
        await fireEvent.press(screen.getByTestId('confirm-ok'));
        await waitFor(() => expect(useOfflineEvalStore.getState().phase).toBe('idle'), { timeout: 8000 });
        await waitFor(() => expect(shown()).toMatch(/^(Start eval|Resume \(\d+ of 21 done\))$/m), { timeout: 8000 });
        await unmount();
    }, 30000);

    it('Share eval result opens the share sheet with the named JSON file', async () => {
        mockState = 'done';
        const { unmount } = await mount();
        await waitFor(() => screen.getByTestId('offline-eval-share'), { timeout: 8000 });
        await fireEvent.press(screen.getByTestId('offline-eval-share'));
        await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/offline-eval-qwen3.5-2b-q4-iphone16promax-2026-12-13.json', { mimeType: 'application/json' }));
        expect(screen.queryByTestId('offline-eval-share-failed')).toBeNull();
        await unmount();
    }, 15000);

    it('says which figures a build lacks instead of sharing a file the judge would refuse', async () => {
        mockBuild.commit = null;
        mockState = 'done';
        const { unmount } = await mount();
        await waitFor(() => screen.getByTestId('offline-eval-share'), { timeout: 8000 });
        await fireEvent.press(screen.getByTestId('offline-eval-share'));
        await waitFor(() => expect(shown()).toMatch(/^This build can't name build\.commit, which the judge needs/m));
        expect(Sharing.shareAsync).not.toHaveBeenCalled();
        await unmount();
    }, 15000);
});
