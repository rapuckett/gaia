// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { DownloadMeter, formatBytes, STALL_NOTICE_S } from '@webui/components/setup/format';
import { isMessageKey, isolate, type MessageKey } from '@webui/i18n/registry';

import { pluralCategory } from '@/i18n/plural';
import type { Translate } from '@/i18n/useT';
import { joinLines } from '@/ui/text/catalogForms';

import type { OfflineDownloadState } from '../../../optional-modules/gaia-offline-engine';
import type { NotifyAnswer } from './downloadNotify';
import { SPACE_MARGIN_BYTES } from './engineConfig';

/** Seconds of steady downloading before an estimate shows, so it never jumps around early. */
export const ETA_AFTER_S = 60;
/** Steady: across the last minute the fastest speed stays within this factor of the slowest. */
const STEADY_RATIO = 1.5;

/** The time left, shown only after a minute of steady speed; a pause, a wait for Wi-Fi or a stall starts the minute again. */
export class OfflineEta {
    private meter = new DownloadMeter();
    private since: number | null = null;
    private speeds: { at: number; speed: number }[] = [];

    update(state: OfflineDownloadState, now: number): number | null {
        if (state.phase !== 'downloading') {
            this.reset();
            return null;
        }
        this.since ??= now;
        const estimate = this.meter.update(state.receivedBytes, state.totalBytes, now);
        if (estimate.stalledFor >= STALL_NOTICE_S) {
            this.reset();
            return null;
        }
        if (estimate.speed !== null && estimate.speed > 0) this.speeds.push({ at: now, speed: estimate.speed });
        while (this.speeds.length > 0 && this.speeds[0]!.at < now - ETA_AFTER_S * 1000) this.speeds.shift();
        if (now - this.since < ETA_AFTER_S * 1000 || estimate.eta === null || this.speeds.length === 0) return null;
        const speeds = this.speeds.map((s) => s.speed);
        return Math.max(...speeds) > STEADY_RATIO * Math.min(...speeds) ? null : estimate.eta;
    }

    reset(): void {
        this.meter = new DownloadMeter();
        this.since = null;
        this.speeds = [];
    }
}

/** Decimal GB, as the model card counts the 46.9 GB download; kept whole in a right-to-left line. */
export function size(bytes: number): string {
    return isolate(formatBytes(bytes), 'ltr');
}

/** "45 min", "3 hours", "2 days": the {eta} inside "about {eta} left". */
export function etaText(seconds: number, t: Translate): string {
    const minutes = Math.max(1, Math.round(seconds / 60));
    if (minutes < 120) return isolate(t.bare('answer.duration.min', { n: minutes }), 'ltr');
    const [unit, n] = minutes <= 48 * 60 ? (['hour', Math.round(minutes / 60)] as const) : (['day', Math.round(minutes / (24 * 60))] as const);
    const key = `schedules.span.${unit}.${pluralCategory(t.locale, n)}`;
    if (!isMessageKey(key)) throw new Error(`The ${t.locale} catalog has no ${key} for the download estimate.`);
    return t.bare(key as MessageKey, { n });
}

/** What the phone needs free to finish: what's left to download (the whole model before it starts) plus the 2 GB margin. */
export function spaceNeeded(state: OfflineDownloadState | null, modelBytes: number): number {
    const remaining = state && state.phase !== 'none' ? Math.max(0, state.totalBytes - state.receivedBytes) : modelBytes;
    return remaining + SPACE_MARGIN_BYTES;
}

export interface StatusLine {
    text: string;
    tone: 'secondary' | 'warning' | 'danger' | 'success';
}

/** The card's one status line for a running, stalled, paused, stopped or finished download; null before it starts. */
export function statusLine(state: OfflineDownloadState, eta: number | null, t: Translate, model: string, imported = false, stalled = false): StatusLine | null {
    const done = size(state.receivedBytes);
    const total = size(state.totalBytes);
    switch (state.phase) {
        case 'none':
            return null;
        case 'downloading': {
            if (state.refetching && imported) {
                return { text: t('mobileApp.offline.copied.mismatch', { file: isolate(state.refetching, 'ltr') }), tone: 'warning' };
            }
            if (stalled) return { text: t('mobileApp.offline.download.stalled'), tone: 'warning' };
            if (state.refetching) return { text: t('mobileApp.offline.download.refetch', { file: isolate(state.refetching, 'ltr') }), tone: 'secondary' };
            const progress = t('mobileApp.offline.download.progress', { done, total });
            return { text: eta === null ? progress : joinLines([progress, t('mobileApp.offline.download.eta', { eta: etaText(eta, t) })], ' · '), tone: 'secondary' };
        }
        case 'waitingWifi':
            return { text: t('mobileApp.offline.download.waitingWifi'), tone: 'secondary' };
        case 'paused':
            return { text: t('mobileApp.offline.download.paused', { done, total }), tone: 'secondary' };
        case 'checking':
            return {
                text: t(imported ? 'mobileApp.offline.copied.checking' : 'mobileApp.offline.download.checking', { n: isolate(String(Math.max(1, state.checked)), 'ltr'), count: isolate(String(state.fileCount), 'ltr') }),
                tone: 'secondary',
            };
        case 'stopped':
            // iOS ends its reasons with a period; the sentence adds its own.
            return { text: t('mobileApp.offline.download.stopped', { reason: isolate((state.error ?? '').replace(/\.+$/, ''), 'ltr') }), tone: 'danger' };
        case 'ready':
            return { text: t('mobileApp.offline.download.ready', { model, size: total }), tone: 'success' };
    }
}

/** Under a running download: it goes on when the person leaves, and whether a notification will say when it ends. */
export function backgroundLine(notify: NotifyAnswer | null, t: Translate): string {
    if (!notify) return t('mobileApp.offline.download.leave');
    switch (notify.state) {
        case 'granted':
            return t('mobileApp.offline.download.leaveNotify');
        case 'off':
            return t('mobileApp.offline.download.leaveNotifyOff');
        case 'unavailable':
            return t('mobileApp.offline.download.leaveNotifyFailed', { reason: isolate(notify.reason.replace(/\.+$/, ''), 'ltr') });
    }
}
