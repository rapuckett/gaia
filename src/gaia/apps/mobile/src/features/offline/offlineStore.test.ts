// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

import { downloadState, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';

import { EXPERT_CACHE_MB, MAX_REPLY_TOKENS, MEASURED_SETTINGS } from './engineConfig';
import { MODEL_PLAN } from './modelFiles';
import { hydrateOfflineStore, offlineEngineAvailable, useOfflineStore } from './offlineStore';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));

const INITIAL = useOfflineStore.getState();

function setup() {
    const engine = fakeOfflineEngine();
    mockNative = engine.native;
    return engine;
}

async function loaded() {
    const engine = setup();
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

    it('loads the default folder with the measured settings and cache', async () => {
        const engine = await loaded();
        expect(engine.native.load).toHaveBeenCalledWith({
            model: 'qwen4-35b-a3b',
            modelDir: engine.native.defaultModelFolder(),
            context: 4096,
            settings: { ...MEASURED_SETTINGS, TF_QWEN4_EXPERT_CACHE_MB: String(EXPERT_CACHE_MB) },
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
        await useOfflineStore.getState().startDownload();
        expect(engine.native.startDownload).toHaveBeenCalledWith(MODEL_PLAN);
        engine.native.startDownload.mockRejectedValueOnce(Object.assign(new Error('this phone needs 48920532176 bytes free and has 1000'), { code: 'DownloadRefused' }));
        await useOfflineStore.getState().startDownload();
        expect(useOfflineStore.getState().error).toBe('this phone needs 48920532176 bytes free and has 1000');
    });

    it('follows download events and stops following when asked', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { download: downloadState('paused', { receivedBytes: 5 }) });
        mockNative = engine.native;
        const unwatch = useOfflineStore.getState().watchDownload();
        expect(useOfflineStore.getState().download?.phase).toBe('paused');
        engine.setDownload(downloadState('downloading', { receivedBytes: 10 }));
        expect(useOfflineStore.getState().download).toMatchObject({ phase: 'downloading', receivedBytes: 10 });
        unwatch();
        engine.setDownload(downloadState('ready'));
        expect(useOfflineStore.getState().download?.phase).toBe('downloading');
    });

    it('unloads the model before deleting its files', async () => {
        const engine = await loaded();
        await useOfflineStore.getState().deleteDownload();
        expect(engine.native.close.mock.invocationCallOrder[0]).toBeLessThan(engine.native.deleteDownload.mock.invocationCallOrder[0]!);
        expect(useOfflineStore.getState().phase).toBe('closed');
    });
});
