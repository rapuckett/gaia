// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { translator } from '@webui/i18n/translator';

import { downloadState } from '@/test-support/fakeOfflineEngine';

import { etaText, OfflineEta } from './downloadText';

const t = translator('en');
const ISOLATES = /[\u2066-\u2069]/g;

/** Feeds one progress event a second at `bytesPerSecond(second)`; returns what the eta said each second. */
function run(eta: OfflineEta, seconds: number, bytesPerSecond: (second: number) => number, start = 0, startBytes = 0) {
    const shown: (number | null)[] = [];
    let bytes = startBytes;
    for (let s = 0; s <= seconds; s++) {
        if (s > 0) bytes += bytesPerSecond(s);
        shown.push(eta.update(downloadState('downloading', { receivedBytes: bytes }), (start + s) * 1000));
    }
    return { shown, bytes };
}

describe('the offline download estimate', () => {
    it('shows nothing for the first minute, then a time left at a steady speed', () => {
        const { shown } = run(new OfflineEta(), 90, () => 50_000_000);
        expect(shown.slice(0, 60).every((s) => s === null)).toBe(true);
        expect(shown[90]).not.toBeNull();
        // 46.9 GB at 50 MB/s is about 15 minutes.
        expect(shown[90]! / 60).toBeGreaterThan(14);
        expect(shown[90]! / 60).toBeLessThan(16);
    });

    it('shows nothing while the speed swings', () => {
        const { shown } = run(new OfflineEta(), 120, (s) => (Math.floor(s / 10) % 2 === 0 ? 10_000_000 : 80_000_000));
        expect(shown.slice(60).every((s) => s === null)).toBe(true);
    });

    it('starts the minute again after a pause', () => {
        const eta = new OfflineEta();
        const first = run(eta, 70, () => 50_000_000);
        expect(first.shown[70]).not.toBeNull();
        expect(eta.update(downloadState('paused', { receivedBytes: first.bytes }), 71_000)).toBeNull();
        const again = run(eta, 30, () => 50_000_000, 72, first.bytes);
        expect(again.shown.every((s) => s === null)).toBe(true);
    });

    it('words the time left in minutes, then hours, then days', () => {
        expect(etaText(45 * 60, t).replace(ISOLATES, '')).toBe('45 min');
        expect(etaText(3 * 3600, t)).toBe('3 hours');
        expect(etaText(3 * 86400, t)).toBe('3 days');
    });
});
