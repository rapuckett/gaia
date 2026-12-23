// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isolate } from '../i18n/registry';

export interface DownloadNotice {
    ok: boolean;
    text: string;
    /** Where the file went, when the notice names it. */
    path?: string;
}

type Translate = (key: 'logs.downloaded' | 'logs.savedTo' | 'logs.saveFailed', params?: Record<string, string>) => string;

/**
 * Call right after the click that starts a save. The browser has no result
 * to wait for, so it is named at once; the desktop app asks where to put the
 * file, so wait for its answer: the chosen path when completed, nothing on
 * cancel, the failure line otherwise. Returns a function that stops waiting.
 */
export function watchDownload(file: string, t: Translate, report: (notice: DownloadNotice | null) => void): () => void {
    const downloads = window.gaiaAPI?.downloads;
    if (!downloads) {
        report({ ok: true, text: t('logs.downloaded', { file: isolate(file, 'ltr') }) });
        return () => {};
    }
    report(null);
    const stop = () => { off(); clearTimeout(giveUp); };
    const off = downloads.onDone((done) => {
        if (done.filename !== file) return;
        stop();
        if (done.state === 'completed' && done.path) report({ ok: true, text: t('logs.savedTo', { path: isolate(done.path, 'ltr') }), path: done.path });
        else if (done.state !== 'cancelled') report({ ok: false, text: t('logs.saveFailed') });
    });
    const giveUp = setTimeout(stop, 10 * 60_000);
    return stop;
}
