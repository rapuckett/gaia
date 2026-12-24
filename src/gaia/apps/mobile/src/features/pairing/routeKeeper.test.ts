// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useConnectionStore } from '@/state/connection';
import { routeUndecided, useRouteChoiceStore } from '@/state/routeChoice';

import type { ProbeResult } from './originChooser';
import { createRouteKeeper } from './routeKeeper';

const HOME = 'https://192.168.1.20:4243';

function keeper() {
    let answer: (result: ProbeResult) => void = () => {};
    const made = createRouteKeeper({
        service: {
            origins: async () => [{ origin: HOME, kind: 'home' }],
            chose: async () => {},
            refreshRoutes: async () => [{ origin: HOME, kind: 'home' }],
            deviceGone: async () => {},
        },
        probe: () => new Promise((resolve) => (answer = resolve)),
        networkClass: async () => 'local',
    });
    return { ...made, answer: (result: ProbeResult) => answer(result) };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('what the app is told about picking an address', () => {
    beforeEach(() => {
        useRouteChoiceStore.setState({ choosing: false, last: null });
        useConnectionStore.setState({ connection: { baseUrl: HOME, pcId: 'pc', pinned: true } });
    });

    it('is undecided until the first choice ends, keeps that through a failure on the same network, and starts afresh on another', async () => {
        const k = keeper();
        const first = k.rechoose('connected');
        await tick();
        expect(routeUndecided(useRouteChoiceStore.getState())).toBe(true);
        k.answer({ failure: 'unreachable' });
        await first;
        expect(useRouteChoiceStore.getState()).toEqual({ choosing: false, last: 'unreachable' });

        const again = k.rechoose('network-failure');
        await tick();
        expect(useRouteChoiceStore.getState()).toEqual({ choosing: true, last: 'unreachable' });

        // A network change replaces the choice still running, whose end no longer counts.
        const moved = k.networkChanged();
        await again;
        await tick();
        expect(routeUndecided(useRouteChoiceStore.getState())).toBe(true);
        k.answer({ status: 200 });
        await moved;
        expect(useRouteChoiceStore.getState()).toEqual({ choosing: false, last: 'chosen' });
    });
});
