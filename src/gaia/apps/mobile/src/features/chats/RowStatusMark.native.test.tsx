// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen, waitFor } from '@testing-library/react-native';
import { noteRowStatus } from '@webui/utils/seenAtWork.core';
import { Platform } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { ThemeProvider } from '@/ui';

import { RowStatusMark } from './RowStatusMark';
import { EyesGateContext, type EyesGate } from './StatusEyes';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const hidden = (id: string) => screen.getByTestId(id, { includeHiddenElements: true });

const mark = (status: Parameters<typeof RowStatusMark>[0]['status'], gate: EyesGate = { awake: true, visible: null }, id = 'a') => (
    <ThemeProvider>
        <EyesGateContext.Provider value={gate}>
            <RowStatusMark id={id} status={status} act="tool" />
        </EyesGateContext.Provider>
    </ThemeProvider>
);

describeNative('a drawer row mark', () => {
    // Jest reports Reduce Motion on, so motion tests turn it off.
    const motion = (reduced: boolean) => jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(reduced);
    afterEach(() => jest.restoreAllMocks());

    it('shows eyes for running and queued', async () => {
        const first = await render(mark('running'));
        expect(hidden('status-eyes-tool')).toBeTruthy();
        await first.unmount();
        await render(mark('queued'));
        expect(hidden('status-eyes-sleepy')).toBeTruthy();
    });

    it('keeps the ring for needs, failed and stopped', async () => {
        const rows = [
            { status: 'waiting', ring: 'needs' },
            { status: 'failed', ring: 'failed' },
            { status: 'stopped', ring: 'stopped' },
        ] as const;
        for (const row of rows) {
            const view = await render(mark(row.status));
            expect(screen.getByTestId(`status-ring-${row.ring}`)).toBeTruthy();
            await view.unmount();
        }
    });

    it('hides the eyes from accessibility', async () => {
        await render(mark('running'));
        expect(hidden('status-eyes-tool').props.importantForAccessibility).toBe('no-hide-descendants');
    });

    // The timers one showing of the eyes starts: eyes under a closed drawer or off screen start none of their own.
    async function timersStarted(gate: EyesGate, id: string): Promise<number> {
        const spy = jest.spyOn(global, 'setTimeout');
        const view = await render(mark('running', gate, id));
        const calls = spy.mock.calls.length;
        await view.unmount();
        spy.mockRestore();
        return calls;
    }

    it('runs a timer only while the drawer is open and the row is on screen', async () => {
        motion(false);
        const closed = await timersStarted({ awake: false, visible: null }, 'a');
        const off = await timersStarted({ awake: true, visible: new Set(['other']) }, 'a');
        const on = await timersStarted({ awake: true, visible: new Set(['a']) }, 'a');
        expect(on).toBeGreaterThan(closed);
        expect(on).toBeGreaterThan(off);
    });

    it('starts no frame timer under Reduce Motion', async () => {
        motion(false);
        const awake = await timersStarted({ awake: true, visible: null }, 'a');
        motion(true);
        const still = await timersStarted({ awake: true, visible: null }, 'a');
        expect(still).toBeLessThan(awake);
    });

    it('smiles once for a chat seen at work, then shows the ring; an unseen done shows the ring at once', async () => {
        motion(false);
        const fresh = await render(mark('done', undefined, 'fresh'));
        expect(screen.getByTestId('status-ring-ready')).toBeTruthy();
        await fresh.unmount();
        noteRowStatus('seen', 'running');
        await render(mark('done', undefined, 'seen'));
        expect(hidden('status-eyes-happy')).toBeTruthy();
        await waitFor(() => expect(screen.getByTestId('status-ring-ready')).toBeTruthy(), { timeout: 5000 });
    });

    it('goes straight to ready under Reduce Motion', async () => {
        motion(true);
        noteRowStatus('r', 'running');
        await render(mark('done', undefined, 'r'));
        await waitFor(() => expect(screen.getByTestId('status-ring-ready')).toBeTruthy());
    });
});
