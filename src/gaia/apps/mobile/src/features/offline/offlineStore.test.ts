// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

import { downloadState, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';

import { EXPERT_CACHE_MB, MAX_REPLY_TOKENS, MEASURED_SETTINGS, systemPrompt } from './engineConfig';
import { DEFAULT_MODEL_KEY, OFFLINE_MODELS } from './modelFiles';
import { hydrateOfflineStore, offlineEngineAvailable, useOfflineStore } from './offlineStore';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));

const INITIAL = useOfflineStore.getState();
const LARGE = OFFLINE_MODELS.large;
const SMALL = OFFLINE_MODELS.small;
const MODEL_PLAN = LARGE.plan!;

function setup(options: Parameters<typeof fakeOfflineEngine>[1] = {}) {
    const engine = fakeOfflineEngine(undefined, options);
    mockNative = engine.native;
    return engine;
}

// The Large model's numbers are what these tests were written against; the Small one has its own tests below.
async function loaded() {
    const engine = setup();
    useOfflineStore.setState({ selected: 'large' });
    await useOfflineStore.getState().load();
    return engine;
}

describe('offline engine store', () => {
    beforeEach(() => {
        useOfflineStore.setState(INITIAL, true);
        void AsyncStorage.clear();
    });
    afterEach(() => {
        mockNative = null;
    });

    it('is unavailable, and never reads storage, in a build without the engine', async () => {
        expect(offlineEngineAvailable()).toBe(false);
        await hydrateOfflineStore();
        expect(useOfflineStore.getState().hydrated).toBe(false);
        await expect(useOfflineStore.getState().load()).resolves.toBeUndefined();
        expect(useOfflineStore.getState().error).toMatch(/GAIA_OFFLINE_ENGINE=1/);
    });

    it('keeps the developer switch across launches', async () => {
        setup();
        await useOfflineStore.getState().setEnabled(true);
        useOfflineStore.setState(INITIAL, true);
        await hydrateOfflineStore();
        expect(useOfflineStore.getState()).toMatchObject({ enabled: true, hydrated: true });
    });

    it('loads the Large folder with the measured settings and cache', async () => {
        const engine = await loaded();
        expect(engine.native.load).toHaveBeenCalledWith({
            model: 'qwen4-35b-a3b',
            modelDir: engine.native.defaultModelFolder('Qwen4-35B-A3B-NVFP4'),
            context: 4096,
            settings: { ...MEASURED_SETTINGS, TF_QWEN4_EXPERT_CACHE_MB: String(EXPERT_CACHE_MB) },
            system: systemPrompt('qwen4-35b-a3b'),
        });
        expect(useOfflineStore.getState().phase).toBe('ready');
    });

    it('streams only its own run into the reply, then keeps the run record', async () => {
        const engine = await loaded();
        const sent = useOfflineStore.getState().send('  Hello  ');
        expect(engine.native.chat).toHaveBeenCalledWith(engine.runId(), 'Hello', { maxNew: MAX_REPLY_TOKENS, temperature: 0 });
        expect(useOfflineStore.getState().phase).toBe('replying');
        engine.emit('Hi');
        engine.emit(' there');
        engine.emit('from another run', 'run-other');
        engine.finish();
        await sent;
        const { messages, lastRun, phase } = useOfflineStore.getState();
        expect(messages.map((m) => [m.role, m.text])).toEqual([
            ['user', 'Hello'],
            ['assistant', 'Hi there'],
        ]);
        expect(lastRun?.decodeTokensPerSecond).toBe(6);
        expect(phase).toBe('ready');
        expect(engine.listenerCount()).toBe(0);
    });

    it('keeps every streamed piece exactly once, through the last one before the turn ends', async () => {
        const engine = await loaded();
        const reply = 'A few names: Juniper, Summit, Scout, Ridge and Maple. Scout and Ridge are short.';
        const pieces = reply.split(' ').map((word, i, all) => (i < all.length - 1 ? `${word} ` : word));
        const sent = useOfflineStore.getState().send('Names?');
        pieces.forEach((piece) => engine.emit(piece));
        engine.finish();
        await sent;
        expect(useOfflineStore.getState().messages[1]?.text).toBe(reply);
    });

    it('stops a running reply through the engine and marks it stopped', async () => {
        const engine = await loaded();
        const sent = useOfflineStore.getState().send('Long answer please');
        useOfflineStore.getState().stop();
        expect(engine.native.stop).toHaveBeenCalledTimes(1);
        engine.finish({ stopped: true });
        await sent;
        expect(useOfflineStore.getState().messages[1]).toMatchObject({ stopped: true });
    });

    it("names the engine's error on a failed reply and stays ready for the next message", async () => {
        const engine = await loaded();
        const sent = useOfflineStore.getState().send('Hello');
        engine.fail('ContextFull');
        await sent;
        const state = useOfflineStore.getState();
        expect(state.messages[1]).toMatchObject({ failed: 'ContextFull' });
        expect(state.error).toBe('ContextFull');
        expect(state.phase).toBe('ready');
    });

    it('shows a failed load and goes back to closed', async () => {
        const engine = setup();
        useOfflineStore.setState({ selected: 'large' });
        engine.native.load.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'NoModel' }));
        await useOfflineStore.getState().load();
        expect(useOfflineStore.getState()).toMatchObject({ phase: 'closed', error: 'NoModel' });
    });

    it('unloads the model when the developer switch goes off', async () => {
        const engine = await loaded();
        await useOfflineStore.getState().setEnabled(false);
        expect(engine.native.close).toHaveBeenCalledTimes(1);
        expect(useOfflineStore.getState()).toMatchObject({ enabled: false, phase: 'closed' });
    });

    it('forgets the conversation on a new one, keeping the model', async () => {
        const engine = await loaded();
        const sent = useOfflineStore.getState().send('Hello');
        engine.finish();
        await sent;
        await useOfflineStore.getState().reset();
        expect(engine.native.reset).toHaveBeenCalledTimes(1);
        expect(useOfflineStore.getState()).toMatchObject({ messages: [], phase: 'ready' });
    });

    it('downloads the pinned plan and refuses loudly when the engine does', async () => {
        const engine = setup();
        useOfflineStore.setState({ selected: 'large' });
        await useOfflineStore.getState().startDownload();
        expect(engine.native.startDownload).toHaveBeenCalledWith('Qwen4-35B-A3B-NVFP4', MODEL_PLAN);
        engine.native.startDownload.mockRejectedValueOnce(Object.assign(new Error('this phone needs 48920532176 bytes free and has 1000'), { code: 'DownloadRefused' }));
        await useOfflineStore.getState().startDownload();
        expect(useOfflineStore.getState().error).toBe('this phone needs 48920532176 bytes free and has 1000');
    });

    it('follows download events and stops following when asked', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { download: downloadState('paused', { receivedBytes: 5 }) });
        mockNative = engine.native;
        const unwatch = useOfflineStore.getState().watchDownload();
        expect(useOfflineStore.getState().models.large.download?.phase).toBe('paused');
        engine.setDownload(downloadState('downloading', { receivedBytes: 10 }));
        expect(useOfflineStore.getState().models.large.download).toMatchObject({ phase: 'downloading', receivedBytes: 10 });
        unwatch();
        engine.setDownload(downloadState('ready'));
        expect(useOfflineStore.getState().models.large.download?.phase).toBe('downloading');
    });

    it('unloads the model before deleting its files, when it is the one loaded', async () => {
        const engine = await loaded();
        await useOfflineStore.getState().deleteDownload();
        expect(engine.native.close.mock.invocationCallOrder[0]).toBeLessThan(engine.native.deleteDownload.mock.invocationCallOrder[0]!);
        expect(useOfflineStore.getState().phase).toBe('closed');
    });

    describe('the Small and Large models', () => {
        it('starts on Small, and keeps the person\'s pick across launches', async () => {
            setup();
            expect(DEFAULT_MODEL_KEY).toBe('small');
            expect(useOfflineStore.getState().selected).toBe('small');
            await hydrateOfflineStore();
            expect(useOfflineStore.getState().selected).toBe('small');
            useOfflineStore.getState().select('large');
            await new Promise((resolve) => setTimeout(resolve, 0));
            useOfflineStore.setState(INITIAL, true);
            await hydrateOfflineStore();
            expect(useOfflineStore.getState().selected).toBe('large');
        });

        it('starts on Small when the saved pick is one this build never offered, and says so', async () => {
            setup();
            await AsyncStorage.setItem('gaia.mobile.offlineEngine.model', 'medium');
            const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
            await hydrateOfflineStore();
            expect(useOfflineStore.getState().selected).toBe('small');
            expect(error).toHaveBeenCalledWith(expect.stringContaining('"medium"'));
            error.mockRestore();
        });

        it('opens a model an earlier build downloaded: the Qwen4 folder name is the Large model\'s', async () => {
            const engine = setup();
            const unwatch = useOfflineStore.getState().watchDownload();
            expect(engine.native.downloadState).toHaveBeenCalledWith('Qwen4-35B-A3B-NVFP4');
            expect(useOfflineStore.getState().models.large.download?.phase).toBe('ready');
            expect(useOfflineStore.getState().modelFolder('large')).toMatch(/\/OfflineModels\/Qwen4-35B-A3B-NVFP4$/);
            unwatch();
        });

        it('keeps each model\'s download apart: a Ready Large and a downloading Small coexist', async () => {
            const engine = setup({ download: downloadState('ready'), smallDownload: downloadState('paused', { receivedBytes: 700_000_000 }, 'small') });
            const unwatch = useOfflineStore.getState().watchDownload();
            engine.setDownload(downloadState('downloading', { receivedBytes: 900_000_000 }, 'small'), 'small');
            const { models } = useOfflineStore.getState();
            expect(models.small.download).toMatchObject({ phase: 'downloading', receivedBytes: 900_000_000 });
            expect(models.large.download?.phase).toBe('ready');
            unwatch();
        });

        it('routes a pause, a delete and a copy to the model asked for and leaves the other alone', async () => {
            const engine = setup({ download: downloadState('ready'), smallDownload: downloadState('downloading', { receivedBytes: 5 }, 'small') });
            const unwatch = useOfflineStore.getState().watchDownload();
            await useOfflineStore.getState().pauseDownload('small');
            expect(engine.native.pauseDownload).toHaveBeenCalledWith(SMALL.folder);
            await useOfflineStore.getState().deleteDownload('small');
            expect(engine.native.deleteDownload).toHaveBeenCalledWith(SMALL.folder);
            expect(useOfflineStore.getState().models.small.download?.phase).toBe('none');
            expect(useOfflineStore.getState().models.large.download?.phase).toBe('ready');
            expect(engine.native.deleteDownload).not.toHaveBeenCalledWith(LARGE.folder);
            unwatch();
        });

        it('deleting the model that is not loaded leaves the loaded one running', async () => {
            const engine = await loaded();
            await useOfflineStore.getState().deleteDownload('small');
            expect(engine.native.close).not.toHaveBeenCalled();
            expect(useOfflineStore.getState().phase).toBe('ready');
        });

        it('refuses a Small download with the missing pin named, if any part of its pin is cleared', async () => {
            const cleared = jest.replaceProperty(OFFLINE_MODELS.small, 'plan', null);
            try {
                const engine = setup();
                await useOfflineStore.getState().startDownload('small');
                expect(engine.native.startDownload).not.toHaveBeenCalled();
                expect(useOfflineStore.getState().error).toMatch(/isn't pinned.*SMALL_MODEL_PIN/);
            } finally {
                cleared.restore();
            }
        });

        it('sends the pinned GGUF: one file at one revision with its size and sha256', async () => {
            const engine = setup();
            await useOfflineStore.getState().startDownload('small');
            expect(engine.native.startDownload).toHaveBeenCalledWith('Qwen3.5-2B-UD-Q4_K_XL', {
                repo: 'unsloth/Qwen3.5-2B-GGUF',
                revision: 'f6d5376be1edb4d416d56da11e5397a961aca8ae',
                files: [{ path: 'Qwen3.5-2B-UD-Q4_K_XL.gguf', bytes: 1_339_752_704, sha256: '0af96165ea615bea39a04118d63f0b6d35908aea850ee4a51aa6151d851b8b35' }],
                copies: [],
            });
        });

        it('loads the Small model on llama.cpp from its own folder', async () => {
            const engine = setup();
            await useOfflineStore.getState().load();
            expect(engine.native.load).toHaveBeenCalledWith({ model: 'qwen3.5-2b-q4', modelDir: engine.native.defaultModelFolder(SMALL.folder), context: 4096, settings: {}, system: systemPrompt('qwen3.5-2b-q4') });
            expect(useOfflineStore.getState()).toMatchObject({ phase: 'ready', loaded: 'small' });
        });

        it('unloads the one model before loading the other', async () => {
            const engine = setup();
            await useOfflineStore.getState().load(undefined, 'small');
            await useOfflineStore.getState().load(undefined, 'large');
            expect(engine.native.close).toHaveBeenCalledTimes(1);
            expect(engine.native.close.mock.invocationCallOrder[0]).toBeLessThan(engine.native.load.mock.invocationCallOrder[1]!);
            expect(useOfflineStore.getState()).toMatchObject({ phase: 'ready', loaded: 'large' });
        });

        it('does not move the picker while a model is loaded, and never moves it by itself', async () => {
            setup();
            await useOfflineStore.getState().load(undefined, 'small');
            useOfflineStore.getState().select('large');
            expect(useOfflineStore.getState().selected).toBe('small');
        });

        it('leaves a phone that can\'t hold the model as it is: no load, no other model, figures refreshed', async () => {
            const engine = setup({ physical: 4 * 1024 ** 3 });
            useOfflineStore.setState({ selected: 'large' });
            await useOfflineStore.getState().load();
            expect(engine.native.load).not.toHaveBeenCalled();
            expect(engine.native.close).not.toHaveBeenCalled();
            expect(useOfflineStore.getState()).toMatchObject({ phase: 'closed', loaded: null, selected: 'large', device: { physicalBytes: 4 * 1024 ** 3 } });
        });

        it('refuses the Small model when iOS lets the app allocate under 2 GB', async () => {
            const engine = setup({ available: 1_700_000_000 });
            await useOfflineStore.getState().load();
            expect(engine.native.load).not.toHaveBeenCalled();
            expect(useOfflineStore.getState().device.availableBytes).toBe(1_700_000_000);
        });
    });
});
