// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { offlineEngine, type OfflineDownloadPhase, type OfflineEngineNative } from '../../../optional-modules/gaia-offline-engine';
import { OFFLINE_MODELS } from './modelFiles';
import { useOfflineStore } from './offlineStore';

// The smoke run exercises the Large model's USB import; every line it logs names the model, as the engine's own lines do.
const MODEL = OFFLINE_MODELS.large;
const tagged = (detail: string) => `model=${MODEL.engineId}${detail ? ` ${detail}` : ''}`;

const MAX_REPLY_LOGGED = 200;

/** `ended` resolves with the phase the check ends in: ready, or whatever it fell back to (stopped, downloading…). */
function watchCheck(native: OfflineEngineNative): { ended: Promise<OfflineDownloadPhase>; cancel: () => void } {
    let unsubscribe = () => {};
    const ended = new Promise<OfflineDownloadPhase>((resolve) => {
        let seenChecking = useOfflineStore.getState().models.large.download?.phase === 'checking';
        let checked = -1;
        unsubscribe = useOfflineStore.subscribe((s) => {
            const download = s.models.large.download;
            if (!download) return;
            if (download.phase === 'checking') {
                seenChecking = true;
                if (download.checked !== checked) {
                    checked = download.checked;
                    native.smokeLog('check', tagged(`${checked}/${download.fileCount}`));
                }
                return;
            }
            if (!seenChecking) return;
            unsubscribe();
            resolve(download.phase);
        });
    });
    return { ended, cancel: () => unsubscribe() };
}

async function smoke(native: OfflineEngineNative, prompt: string, settings: Record<string, string>): Promise<void> {
    const log = (step: string, detail = '') => native.smokeLog(step, tagged(detail));
    const store = useOfflineStore.getState;
    const fail = (step: string, detail: string | null) => log('fail', `${step}: ${detail ?? 'no error given'}`);

    log('start', `settings=${JSON.stringify(settings)}`);
    await store().setEnabled(true);
    store().select('large');
    log('switch', 'on');

    const stopWatching = store().watchDownload();
    try {
        if (store().models.large.download?.phase !== 'ready') {
            const copied = store().models.large.copied;
            if (!copied) return fail('import', `no copied model folder in Documents; download phase ${store().models.large.download?.phase ?? 'unknown'}`);
            log('import', copied);
            const check = watchCheck(native);
            await store().importCopiedFolder('large');
            const error = store().error;
            if (error) {
                check.cancel();
                return fail('import', error);
            }
            const phase = await check.ended;
            // A file that failed its check starts a 47 GB download; the smoke never pulls the model.
            if (phase === 'downloading' || phase === 'waitingWifi') await store().pauseDownload('large');
            if (phase !== 'ready') return fail('check', `${phase}: ${store().models.large.download?.error ?? store().models.large.download?.refetching ?? ''}`);
        }
        log('check', 'ready');
    } finally {
        stopWatching();
    }
    log('status', JSON.stringify(store().modelStatus('large')));

    await store().load(settings, 'large');
    if (store().phase !== 'ready') return fail('load', store().error);
    log('load', `ready footprint=${native.telemetry().footprintBytes ?? 'unknown'}`);

    let pieces = 0;
    const started = Date.now();
    const stream = native.addListener('onPiece', () => {
        pieces += 1;
        if (pieces === 1) log('first-piece', `${Date.now() - started} ms`);
    });
    try {
        await store().send(prompt);
    } finally {
        stream.remove();
    }
    const reply = store().messages.at(-1);
    const run = store().lastRun;
    if (!run || reply?.failed) return fail('chat', reply?.failed ?? store().error);
    log(
        'chat',
        `pieces=${pieces} generated=${run.generated} ttft=${run.ttftSeconds ?? 'none'} s decode=${run.decodeTokensPerSecond.toFixed(2)} tok/s peak=${run.runPeakFootprintBytes ?? 'unknown'}`,
    );
    log('reply', JSON.stringify(reply?.text.slice(0, MAX_REPLY_LOGGED) ?? ''));

    const runLog = store().runLogUrl();
    if (!runLog) return fail('share', 'runs.jsonl was not written');
    log('share', runLog);

    await store().close();
    log('done', 'ok');
}

/**
 * Flagged builds only (the engine module exists nowhere else): a launch with `-GaiaOfflineSmoke <prompt>` imports a
 * copied model folder, checks it, loads it, sends one message and confirms the run log, logging each step as
 * `GAIA_OFFLINE_SMOKE`, so the simulator can be driven with no UI driver. An ordinary launch does nothing.
 */
export async function runOfflineSmokeIfAsked(): Promise<void> {
    const native = offlineEngine();
    if (!native) return;
    let request;
    try {
        request = native.smokeRequest();
    } catch (error) {
        native.smokeLog('fail', tagged(`request: ${error instanceof Error ? error.message : String(error)}`));
        return;
    }
    if (!request) return;
    try {
        await smoke(native, request.prompt, request.settings);
    } catch (error) {
        native.smokeLog('fail', tagged(`error: ${error instanceof Error ? error.message : String(error)}`));
    }
}
