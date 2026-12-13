// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { waitFor } from '@testing-library/react-native';

import { downloadState, fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';

import { EXPERT_CACHE_MB, MEASURED_SETTINGS, systemPrompt } from './engineConfig';
import { OFFLINE_MODELS } from './modelFiles';
import { useOfflineStore } from './offlineStore';
import { runOfflineSmokeIfAsked } from './smoke';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));

const INITIAL = useOfflineStore.getState();
const MODEL_PLAN = OFFLINE_MODELS.large.plan!;
const TAG = 'model=qwen4-35b-a3b';
const COPIED = '/var/mobile/Containers/Data/Application/APP/Documents/Qwen4-35B-A3B-NVFP4';
const RUN_LOG = 'file:///var/mobile/Containers/Data/Application/APP/Library/Application%20Support/GaiaOfflineEngine/runs.jsonl';
const SMOKE = { prompt: 'Say hello in five words.', settings: { TF_QWEN4_RESIDENT_Q8_FILE: '1' } };

function copiedEngine() {
    const engine = fakeOfflineEngine(READY_FOLDER, { download: downloadState('none'), copied: COPIED, runLog: RUN_LOG, smoke: SMOKE });
    mockNative = engine.native;
    return engine;
}

const steps = (engine: ReturnType<typeof fakeOfflineEngine>) => engine.native.smokeLog.mock.calls.map(([step]) => step);

describe('offline smoke run', () => {
    beforeEach(() => {
        useOfflineStore.setState(INITIAL, true);
        void AsyncStorage.clear();
    });
    afterEach(() => {
        mockNative = null;
    });

    it('does nothing on an ordinary launch', async () => {
        const engine = fakeOfflineEngine();
        mockNative = engine.native;
        await runOfflineSmokeIfAsked();
        expect(engine.native.smokeLog).not.toHaveBeenCalled();
        expect(engine.native.load).not.toHaveBeenCalled();
        expect(useOfflineStore.getState().enabled).toBe(false);
    });

    it('imports the copied folder, checks it, loads with the launch settings, chats and finds the run log', async () => {
        const engine = copiedEngine();
        const run = runOfflineSmokeIfAsked();
        await waitFor(() => expect(engine.native.importCopiedFolder).toHaveBeenCalledWith('Qwen4-35B-A3B-NVFP4', MODEL_PLAN));
        engine.setDownload(downloadState('checking', { checked: 3 }));
        engine.setDownload(downloadState('ready'));
        await waitFor(() => expect(engine.native.chat).toHaveBeenCalled());
        expect(engine.native.load).toHaveBeenCalledWith({
            model: 'qwen4-35b-a3b',
            modelDir: READY_FOLDER.path,
            context: 4096,
            settings: { ...MEASURED_SETTINGS, TF_QWEN4_EXPERT_CACHE_MB: String(EXPERT_CACHE_MB), TF_QWEN4_RESIDENT_Q8_FILE: '1' },
            system: systemPrompt('qwen4-35b-a3b'),
        });
        expect(engine.native.chat).toHaveBeenCalledWith(expect.any(String), SMOKE.prompt, expect.anything());
        engine.emit('Hello there, from the phone.');
        engine.finish();
        await run;

        expect(steps(engine)).toEqual(['start', 'switch', 'import', 'check', 'check', 'check', 'status', 'load', 'first-piece', 'chat', 'reply', 'share', 'done']);
        expect(engine.native.smokeLog).toHaveBeenCalledWith('check', `${TAG} 3/${MODEL_PLAN.files.length + MODEL_PLAN.copies.length}`);
        expect(engine.native.smokeLog).toHaveBeenCalledWith('reply', `${TAG} ${JSON.stringify('Hello there, from the phone.')}`);
        expect(engine.native.smokeLog).toHaveBeenCalledWith('share', `${TAG} ${RUN_LOG}`);
        // Every line names the model, as the engine's own lines do.
        for (const [, detail] of engine.native.smokeLog.mock.calls) expect(detail).toMatch(/^model=qwen4-35b-a3b/);
        expect(engine.native.close).toHaveBeenCalled();
        expect(useOfflineStore.getState().enabled).toBe(true);
    });

    it('pauses instead of downloading when a copied file fails its check, and never loads', async () => {
        const engine = copiedEngine();
        const run = runOfflineSmokeIfAsked();
        await waitFor(() => expect(engine.native.importCopiedFolder).toHaveBeenCalled());
        engine.setDownload(downloadState('downloading', { refetching: 'model-00003-of-00011.safetensors' }));
        await run;

        expect(engine.native.pauseDownload).toHaveBeenCalled();
        expect(engine.native.load).not.toHaveBeenCalled();
        expect(engine.native.smokeLog).toHaveBeenLastCalledWith('fail', expect.stringMatching(/^model=qwen4-35b-a3b check: downloading/));
    });

    it('fails at the import with no copied folder and no model in place', async () => {
        const engine = fakeOfflineEngine(READY_FOLDER, { download: downloadState('none'), smoke: SMOKE });
        mockNative = engine.native;
        await runOfflineSmokeIfAsked();
        expect(engine.native.importCopiedFolder).not.toHaveBeenCalled();
        expect(engine.native.smokeLog).toHaveBeenLastCalledWith('fail', `${TAG} import: no copied model folder in Documents; download phase none`);
    });
});
