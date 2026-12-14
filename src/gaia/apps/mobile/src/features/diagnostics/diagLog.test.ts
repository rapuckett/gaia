// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from '@testing-library/react-native';

import { diagLine, diskProblem, formatFields, loadedSnapshot, MAX_LINE_CHARS, MAX_LINES, resetDiagLog, SAVE_DELAY_MS, snapshot, type DiagStore } from './diagLog';

function memoryStore(initial: string | null = null): DiagStore & { text: string | null; writes: number } {
    const store = {
        text: initial,
        writes: 0,
        read: async () => store.text,
        write: async (text: string) => {
            store.text = text;
            store.writes += 1;
        },
    };
    return store;
}

afterEach(() => {
    jest.useRealTimers();
    resetDiagLog();
});

describe('the ring', () => {
    it(`keeps only the newest ${MAX_LINES} lines, oldest first`, () => {
        resetDiagLog();
        for (let i = 0; i < MAX_LINES + 500; i++) diagLine('GAIA_DRAWER_SCROLL', `scroll y=${i}`);
        const lines = snapshot();
        expect(lines).toHaveLength(MAX_LINES);
        expect(lines[0]).toMatch(/^GAIA_DRAWER_SCROLL \d+ scroll y=500$/);
        expect(lines.at(-1)).toMatch(new RegExp(`scroll y=${MAX_LINES + 499}$`));
    });

    it('cuts a long line, so the ring stays a few hundred KB at most', () => {
        resetDiagLog();
        diagLine('GAIA_VOICE_STEP', `listen start ${JSON.stringify({ pad: 'x'.repeat(1000) })}`);
        const [line] = snapshot();
        expect(line).toHaveLength(MAX_LINE_CHARS);
        expect(line.endsWith('…')).toBe(true);
        expect(MAX_LINES * MAX_LINE_CHARS).toBeLessThanOrEqual(400_000);
    });

    it('writes numbers rounded and booleans as they are', () => {
        expect(formatFields('scroll', { y: 12.6, following: false })).toBe('scroll y=13 following=false');
        expect(formatFields('list-mount')).toBe('list-mount');
    });
});

describe('the disk copy', () => {
    it("puts the last run's lines in front of this run's", async () => {
        const store = memoryStore('GAIA_DRAWER_SCROLL 1 drawer-open\nGAIA_VOICE_STEP 2 listen start {}');
        resetDiagLog(store);
        diagLine('GAIA_DRAWER_SCROLL', 'list-mount');
        const lines = await loadedSnapshot();
        expect(lines.slice(0, 2)).toEqual(['GAIA_DRAWER_SCROLL 1 drawer-open', 'GAIA_VOICE_STEP 2 listen start {}']);
        expect(lines[2]).toMatch(/^GAIA_DRAWER_SCROLL \d+ list-mount$/);
    });

    it('saves once a burst of lines settles, not on every line', async () => {
        jest.useFakeTimers();
        const store = memoryStore();
        resetDiagLog(store);
        for (let i = 0; i < 50; i++) diagLine('GAIA_DRAWER_SCROLL', `scroll y=${i}`);
        expect(store.writes).toBe(0);
        await act(async () => {
            jest.advanceTimersByTime(SAVE_DELAY_MS);
        });
        expect(store.writes).toBe(1);
        expect(store.text?.split('\n')).toHaveLength(50);
        expect(diskProblem()).toBeNull();
    });

    it("says why the copy wasn't saved, instead of dropping the error", async () => {
        jest.useFakeTimers();
        resetDiagLog({ read: async () => null, write: async () => Promise.reject(new Error('disk full')) });
        diagLine('GAIA_DRAWER_SCROLL', 'list-mount');
        await act(async () => {
            jest.advanceTimersByTime(SAVE_DELAY_MS);
        });
        expect(diskProblem()).toBe('disk copy not saved: Error: disk full');
        expect(snapshot()).toHaveLength(1);
    });
});
