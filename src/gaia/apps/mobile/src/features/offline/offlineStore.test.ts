// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

import { translator } from '@/i18n/useT';
import { downloadState, fakeNotifier, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';

import { downloadNotice } from './downloadNotify';
import { EXPERT_CACHE_MB, MAX_REPLY_TOKENS, MEASURED_SETTINGS, systemPrompt } from './engineConfig';
import { defaultModelKey, OFFLINE_MODELS, setSmallModelOfferedForTests } from './modelFiles';
import { downloadedModel, hydrateOfflineStore, offlineEngineAvailable, setOfflineNotifier, someModelFits, STALL_MS, stopFollowingDownloads, stopIdleRelease, turnTimingLine, useOfflineStore, withdrawnSmallDownload } from './offlineStore';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));

// These cover the Small model as offered; the flag-off tests turn it back off.
const INITIAL = { ...useOfflineStore.getState(), selected: 'small' as const };
beforeEach(() => setSmallModelOfferedForTests(true));
afterEach(() => setSmallModelOfferedForTests());
const LARGE = OFFLINE_MODELS.large;
const SMALL = OFFLINE_MODELS.small;
const MODEL_PLAN = LARGE.plan!;

function setup(options: Parameters<typeof fakeOfflineEngine>[1] = {}) {
    const engine = fakeOfflineEngine(undefined, options);
    mockNative = engine.native;
    return engine;
}

// The Large model's numbers are what these tests were written against; the Small one has its own tests below.
async function waitForPhase(phase: string) {
    for (let i = 0; i < 50 && useOfflineStore.getState().phase !== phase; i++) await Promise.resolve();
    expect(useOfflineStore.getState().phase).toBe(phase);
}

async function loaded() {
    const engine = setup();
    useOfflineStore.setState({ selected: 'large' });
    await useOfflineStore.getState().load();
    return engine;
}

describe('offline engine store', () => {
    beforeEach(() => {
        useOfflineStore.setState(INITIAL, true);
        setOfflineNotifier(fakeNotifier());
        void AsyncStorage.clear();
    });
    afterEach(() => {
        stopFollowingDownloads();
        stopIdleRelease();
        setOfflineNotifier(null);
        mockNative = null;
    });

    it('is unavailable, and never reads storage, in a build without the engine', async () => {
        expect(offlineEngineAvailable()).toBe(false);
        await hydrateOfflineStore();
        expect(useOfflineStore.getState().hydrated).toBe(false);
        await expect(useOfflineStore.getState().load()).resolves.toBeUndefined();
        expect(useOfflineStore.getState().error).toMatch(/GAIA_OFFLINE_ENGINE=1/);
    });

    it('keeps a phone that had the old developer switch on as it was: its model stays picked and nothing is deleted', async () => {
        const engine = setup();
        await AsyncStorage.setItem('gaia.mobile.offlineEngine.enabled', '1');
        await AsyncStorage.setItem('gaia.mobile.offlineEngine.model', 'large');
        await hydrateOfflineStore();
        expect(useOfflineStore.getState()).toMatchObject({ selected: 'large', hydrated: true });
        expect(engine.native.deleteDownload).not.toHaveBeenCalled();
        expect(await AsyncStorage.getItem('gaia.mobile.offlineEngine.enabled')).toBe('1');
    });

    it('begins a new chat on a model: unloads the other, clears the last conversation, loads it and sends the first message', async () => {
        const engine = await loaded();
        const first = useOfflineStore.getState().send('Old question');
        engine.finish();
        await first;
        expect(useOfflineStore.getState().messages).toHaveLength(2);
        const begun = useOfflineStore.getState().begin('small', 'Hello from New chat');
        await waitForPhase('replying');
        expect(engine.native.close).toHaveBeenCalledTimes(1);
        expect(engine.native.load).toHaveBeenLastCalledWith(expect.objectContaining({ model: SMALL.engineId }));
        expect(useOfflineStore.getState().messages.map((m) => m.text)).toEqual(['Hello from New chat', '']);
        engine.finish();
        await begun;
        expect(useOfflineStore.getState()).toMatchObject({ selected: 'small', loaded: 'small', phase: 'ready' });
        expect(await AsyncStorage.getItem('gaia.mobile.offlineEngine.model')).toBe('small');
    });

    it('begins on the loaded model by forgetting its conversation, without loading again', async () => {
        const engine = await loaded();
        await useOfflineStore.getState().begin('large');
        expect(engine.native.load).toHaveBeenCalledTimes(1);
        expect(engine.native.close).not.toHaveBeenCalled();
        expect(useOfflineStore.getState()).toMatchObject({ phase: 'ready', loaded: 'large', messages: [] });
    });

    describe('warming a model before the first message', () => {
        async function readied() {
            const engine = setup();
            useOfflineStore.getState().followDownloads();
            return engine;
        }

        it('loads a downloaded model once, however often it is asked', async () => {
            const engine = await readied();
            await useOfflineStore.getState().warm('small');
            await useOfflineStore.getState().warm('small');
            expect(engine.native.load).toHaveBeenCalledTimes(1);
            expect(engine.native.load).toHaveBeenCalledWith(expect.objectContaining({ model: SMALL.engineId }));
            expect(useOfflineStore.getState()).toMatchObject({ phase: 'ready', loaded: 'small', selected: defaultModelKey() });
        });

        it('leaves a conversation in memory alone, and loads nothing that is not downloaded', async () => {
            const engine = setup({ smallDownload: downloadState('none', {}, 'small') });
            useOfflineStore.getState().followDownloads();
            await useOfflineStore.getState().warm('small');
            expect(engine.native.load).not.toHaveBeenCalled();
            await useOfflineStore.getState().load(undefined, 'large');
            const sent = useOfflineStore.getState().send('Hello');
            engine.finish();
            await sent;
            await useOfflineStore.getState().warm('small');
            expect(engine.native.close).not.toHaveBeenCalled();
            expect(useOfflineStore.getState()).toMatchObject({ loaded: 'large', phase: 'ready' });
        });

        it('unloads another warmed model before loading the new one', async () => {
            const engine = await readied();
            await useOfflineStore.getState().warm('small');
            engine.native.load.mockClear();
            await useOfflineStore.getState().warm('large');
            expect(engine.native.close).toHaveBeenCalledTimes(1);
            expect(engine.native.load).toHaveBeenCalledTimes(1);
            expect(engine.native.close.mock.invocationCallOrder[0]).toBeLessThan(engine.native.load.mock.invocationCallOrder[0]!);
            expect(useOfflineStore.getState()).toMatchObject({ phase: 'ready', loaded: 'large' });
        });

        it('sends a first message that arrives mid-load once the load ends, instead of dropping it', async () => {
            const engine = await readied();
            let finishLoad = () => undefined as void;
            engine.native.load.mockImplementationOnce(
                () => new Promise((resolve) => (finishLoad = () => resolve({ model: 'qwen4-35b-a3b' as const, loadSeconds: 2, before: {} as never, after: {} as never }))),
            );
            const warming = useOfflineStore.getState().warm('small');
            expect(useOfflineStore.getState().phase).toBe('loading');
            const begun = useOfflineStore.getState().begin('small', 'Hello');
            finishLoad();
            await warming;
            await waitForPhase('replying');
            expect(engine.native.chat).toHaveBeenCalledWith(expect.any(String), 'Hello', expect.anything());
            expect(engine.native.load).toHaveBeenCalledTimes(1);
            engine.finish();
            await begun;
        });

        it('unloads a warmed model when the app goes to the background, but never a chat under way', async () => {
            const handlers: Record<string, (state?: string) => void> = {};
            const original = AppState.addEventListener;
            AppState.addEventListener = ((event: string, handler: (state?: string) => void) => {
                handlers[event] = handler;
                return { remove: () => undefined };
            }) as typeof AppState.addEventListener;
            try {
                const engine = await readied();
                await useOfflineStore.getState().warm('small');
                handlers.change!('background');
                await waitForPhase('closed');
                expect(engine.native.close).toHaveBeenCalledTimes(1);
                // react-native-web has no memory warning to listen for.
                if (handlers.memoryWarning) {
                    await useOfflineStore.getState().warm('small');
                    handlers.memoryWarning();
                    await waitForPhase('closed');
                    expect(engine.native.close).toHaveBeenCalledTimes(2);
                }
                await useOfflineStore.getState().warm('small');
                const closes = engine.native.close.mock.calls.length;
                const sent = useOfflineStore.getState().send('Hello');
                engine.finish();
                await sent;
                handlers.memoryWarning?.();
                handlers.change!('background');
                await Promise.resolve();
                expect(engine.native.close).toHaveBeenCalledTimes(closes);
                expect(useOfflineStore.getState().phase).toBe('ready');
            } finally {
                AppState.addEventListener = original;
            }
        });
    });

    it('keeps a model loaded by hand through the background', async () => {
        const engine = await loaded();
        await useOfflineStore.getState().warm('large');
        await useOfflineStore.getState().releaseIdle();
        expect(engine.native.close).not.toHaveBeenCalled();
        expect(useOfflineStore.getState().phase).toBe('ready');
    });

    it('splits a phone turn\'s wait into the load, the prompt read, the first word and the writing', () => {
        const run = { model: 'qwen3.5-2b-q4', ttftSeconds: 1.5, prefillSeconds: 1.2, promptTokens: 900, generated: 40, decodeSeconds: 3 } as never;
        expect(turnTimingLine(4, run)).toBe(
            'GAIA phone turn (qwen3.5-2b-q4): model load waited 4.0 s, prompt read 1.2 s (900 tokens), first word after 5.5 s, 40 tokens written in 3.0 s',
        );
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

    it('knows whether any model fits this phone, and which one is downloaded', () => {
        setup({ physical: 4 * 1024 ** 3, available: 1_000_000_000, smallDownload: downloadState('none', {}, 'small'), download: downloadState('none') });
        useOfflineStore.getState().followDownloads();
        expect(someModelFits(useOfflineStore.getState())).toBe(false);
        expect(downloadedModel(useOfflineStore.getState())).toBeNull();
        setup({ smallDownload: downloadState('ready', {}, 'small'), download: downloadState('none') });
        stopFollowingDownloads();
        useOfflineStore.setState({ selected: 'large' });
        useOfflineStore.getState().followDownloads();
        expect(someModelFits(useOfflineStore.getState())).toBe(true);
        expect(downloadedModel(useOfflineStore.getState())).toBe('small');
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

    it('keeps following the downloads after the screen that asked has gone', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { download: downloadState('paused', { receivedBytes: 5 }) });
        mockNative = engine.native;
        useOfflineStore.getState().followDownloads();
        expect(useOfflineStore.getState().models.large.download?.phase).toBe('paused');
        engine.setDownload(downloadState('downloading', { receivedBytes: 10 }));
        expect(useOfflineStore.getState().models.large.download).toMatchObject({ phase: 'downloading', receivedBytes: 10 });
        // A second screen asking again neither doubles the subscription nor loses it.
        useOfflineStore.getState().followDownloads();
        expect(engine.downloadListenerCount()).toBe(1);
        engine.setDownload(downloadState('ready'));
        expect(useOfflineStore.getState().models.large.download?.phase).toBe('ready');
    });

    it('reattaches after a relaunch: a download iOS kept going shows its progress, and nothing restarts it', async () => {
        const engine = setup({ download: downloadState('downloading', { receivedBytes: 12_400_000_000, filesDone: 2 }) });
        useOfflineStore.getState().followDownloads();
        engine.relaunch();
        stopFollowingDownloads();
        useOfflineStore.setState(INITIAL, true);
        // iOS went on while the app was gone; the new process reads where it got to.
        engine.setDownload(downloadState('downloading', { receivedBytes: 20_000_000_000, filesDone: 4 }));
        useOfflineStore.getState().followDownloads();
        expect(useOfflineStore.getState().models.large.download).toMatchObject({ phase: 'downloading', receivedBytes: 20_000_000_000, filesDone: 4 });
        expect(engine.native.startDownload).not.toHaveBeenCalled();
        engine.setDownload(downloadState('downloading', { receivedBytes: 21_000_000_000, filesDone: 4 }));
        expect(useOfflineStore.getState().models.large.download?.receivedBytes).toBe(21_000_000_000);
    });

    it('marks a download stalled after a minute with nothing arriving, and clears it when bytes move', async () => {
        const engine = setup({ download: downloadState('downloading', { receivedBytes: 10 }) });
        useOfflineStore.getState().followDownloads();
        const start = Date.now();
        useOfflineStore.getState().checkStalls(start + STALL_MS - 1_000);
        expect(useOfflineStore.getState().models.large.stalled).toBe(false);
        useOfflineStore.getState().checkStalls(start + STALL_MS);
        expect(useOfflineStore.getState().models.large.stalled).toBe(true);
        engine.setDownload(downloadState('downloading', { receivedBytes: 20 }));
        expect(useOfflineStore.getState().models.large.stalled).toBe(false);
    });

    it('retries a stalled download by pausing it, keeping its resume data, and starting it again', async () => {
        const engine = setup({ download: downloadState('downloading', { receivedBytes: 10 }) });
        useOfflineStore.setState({ selected: 'large' });
        useOfflineStore.getState().followDownloads();
        useOfflineStore.getState().checkStalls(Date.now() + STALL_MS);
        await useOfflineStore.getState().retryDownload();
        expect(engine.native.pauseDownload).toHaveBeenCalledWith(LARGE.folder);
        expect(engine.native.startDownload).toHaveBeenCalledWith(LARGE.folder, MODEL_PLAN);
        expect(engine.native.pauseDownload.mock.invocationCallOrder[0]).toBeLessThan(engine.native.startDownload.mock.invocationCallOrder[0]!);
        expect(useOfflineStore.getState().models.large).toMatchObject({ stalled: false, download: { phase: 'downloading' } });
    });

    it('asks to notify only once a download has started, and a refusal leaves it running', async () => {
        const notifier = fakeNotifier({ state: 'off' });
        setOfflineNotifier(notifier);
        const engine = setup({ download: downloadState('none') });
        useOfflineStore.setState({ selected: 'large' });
        useOfflineStore.getState().followDownloads();
        expect(notifier.asks()).toBe(0);
        await useOfflineStore.getState().startDownload();
        expect(notifier.asks()).toBe(1);
        expect(engine.native.startDownload.mock.invocationCallOrder[0]).toBeDefined();
        expect(useOfflineStore.getState()).toMatchObject({ notify: { state: 'off' }, models: { large: { download: { phase: 'downloading' } } } });
    });

    it('never asks to notify when the download was refused', async () => {
        const notifier = fakeNotifier();
        setOfflineNotifier(notifier);
        const engine = setup({ download: downloadState('none') });
        engine.native.startDownload.mockRejectedValueOnce(new Error('this phone needs 3000000000 bytes free and has 1000'));
        await useOfflineStore.getState().startDownload('large');
        expect(notifier.asks()).toBe(0);
        expect(useOfflineStore.getState().error).toBe('this phone needs 3000000000 bytes free and has 1000');
    });

    it('hands the native downloader the notification, which it posts once the download finishes or fails', async () => {
        const t = translator('en');
        const engine = setup({ download: downloadState('none'), smallDownload: downloadState('none', {}, 'small') });
        await useOfflineStore.getState().startDownload('large', downloadNotice(t, 'large'));
        engine.setDownload(downloadState('checking', { receivedBytes: LARGE.bytes }));
        engine.setDownload(downloadState('ready'));
        await useOfflineStore.getState().startDownload('small', downloadNotice(t, 'small'));
        engine.setDownload(downloadState('stopped', { error: 'The network connection was lost.' }, 'small'), 'small');
        const posted = engine.posted().map((n) => ({ ...n, body: n.body.replace(/[\u2066-\u2069]/g, '') }));
        expect(posted).toEqual([
            { title: 'Offline model downloaded', body: 'Qwen4 35B is on this phone. Open GAIA to chat with it, no PC needed.' },
            { title: 'Offline model download stopped', body: 'Qwen3.5 2B stopped downloading. Open GAIA to see why and pick it up again.' },
        ]);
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
            expect(defaultModelKey()).toBe('small');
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
            useOfflineStore.getState().followDownloads();
            expect(engine.native.downloadState).toHaveBeenCalledWith('Qwen4-35B-A3B-NVFP4');
            expect(useOfflineStore.getState().models.large.download?.phase).toBe('ready');
            expect(useOfflineStore.getState().modelFolder('large')).toMatch(/\/OfflineModels\/Qwen4-35B-A3B-NVFP4$/);
        });

        it('keeps each model\'s download apart: a Ready Large and a downloading Small coexist', async () => {
            const engine = setup({ download: downloadState('ready'), smallDownload: downloadState('paused', { receivedBytes: 700_000_000 }, 'small') });
            useOfflineStore.getState().followDownloads();
            engine.setDownload(downloadState('downloading', { receivedBytes: 900_000_000 }, 'small'), 'small');
            const { models } = useOfflineStore.getState();
            expect(models.small.download).toMatchObject({ phase: 'downloading', receivedBytes: 900_000_000 });
            expect(models.large.download?.phase).toBe('ready');
        });

        it('routes a pause, a delete and a copy to the model asked for and leaves the other alone', async () => {
            const engine = setup({ download: downloadState('ready'), smallDownload: downloadState('downloading', { receivedBytes: 5 }, 'small') });
            useOfflineStore.getState().followDownloads();
            await useOfflineStore.getState().pauseDownload('small');
            expect(engine.native.pauseDownload).toHaveBeenCalledWith(SMALL.folder);
            await useOfflineStore.getState().deleteDownload('small');
            expect(engine.native.deleteDownload).toHaveBeenCalledWith(SMALL.folder);
            expect(useOfflineStore.getState().models.small.download?.phase).toBe('none');
            expect(useOfflineStore.getState().models.large.download?.phase).toBe('ready');
            expect(engine.native.deleteDownload).not.toHaveBeenCalledWith(LARGE.folder);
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

describe('the offline store with the Small model turned off (SMALL_MODEL_OFFERED)', () => {
    beforeEach(() => {
        setSmallModelOfferedForTests(false);
        useOfflineStore.setState({ ...INITIAL, selected: defaultModelKey() }, true);
        setOfflineNotifier(fakeNotifier());
        void AsyncStorage.clear();
    });
    afterEach(() => {
        stopFollowingDownloads();
        setOfflineNotifier(null);
        mockNative = null;
    });

    it('moves a saved Small pick to Large on launch, and says why', async () => {
        setup();
        expect(defaultModelKey()).toBe('large');
        await AsyncStorage.setItem('gaia.mobile.offlineEngine.model', 'small');
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        await hydrateOfflineStore();
        expect(useOfflineStore.getState().selected).toBe('large');
        expect(error).toHaveBeenCalledWith(expect.stringContaining('"small" is not one this build offers'));
        error.mockRestore();
    });

    it('never picks, starts or falls back to Small, and keeps its download aside, unused', async () => {
        const engine = setup({ smallDownload: downloadState('ready', {}, 'small'), download: downloadState('none') });
        useOfflineStore.getState().followDownloads();
        useOfflineStore.getState().select('small');
        expect(useOfflineStore.getState().selected).toBe('large');
        expect(downloadedModel(useOfflineStore.getState())).toBeNull();
        expect(withdrawnSmallDownload(useOfflineStore.getState())?.phase).toBe('ready');

        await useOfflineStore.getState().begin('small');
        expect(engine.native.load).not.toHaveBeenCalled();
        expect(useOfflineStore.getState().error).toMatch(/^Qwen3\.5 2B isn't available in this version of GAIA yet\. Choose another model\.$/);
        expect(engine.native.deleteDownload).not.toHaveBeenCalled();
    });

    it('says nothing about Small to a phone that never downloaded it', () => {
        setup({ smallDownload: downloadState('none', {}, 'small'), download: downloadState('ready') });
        useOfflineStore.getState().followDownloads();
        expect(withdrawnSmallDownload(useOfflineStore.getState())).toBeNull();
        expect(downloadedModel(useOfflineStore.getState())).toBe('large');
    });
});
