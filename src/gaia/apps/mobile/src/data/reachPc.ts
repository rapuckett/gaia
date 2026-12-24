// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GaiaClient } from '@/api/client.types';
import { GaiaNetworkError } from '@/api/errors';
import { AWAY_DELAY_MS, AWAY_PROBE_MS } from '@/features/pairing/originChooser';
import { lookForRoute, routeUndecided, useRouteChoiceStore } from '@/state/routeChoice';

/** How long a PC gets to answer anything at all: what picking its address may take, home addresses and then away ones. */
export const REACH_LIMIT_MS = AWAY_DELAY_MS + AWAY_PROBE_MS;
/** The longest wait while the address is still being picked, or was just picked and is about to be used. */
export const REACH_MAX_MS = 10_000;
const REACH_RETRY_MS = 1000;

export type Reach = { answered: true } | { answered: false; error: GaiaNetworkError };

/**
 * Whether the PC answers at all, asked with its cheap health read, which never waits for the model server.
 * Any answer counts, a refusal by the PC too. `retry` asks again after a refused connection, for a PC that may be starting.
 */
export function reachPc(client: GaiaClient, { retry = false, signal }: { retry?: boolean; signal?: AbortSignal } = {}): Promise<Reach> {
    return new Promise((resolve) => {
        const request = new AbortController();
        const startedAt = Date.now();
        const timers = new Set<ReturnType<typeof setTimeout>>();
        let refused: GaiaNetworkError | null = null;
        let justChosen = false;
        let done = false;

        const finish = (reach: Reach) => {
            if (done) return;
            done = true;
            timers.forEach(clearTimeout);
            unsubscribe();
            signal?.removeEventListener('abort', giveUp);
            request.abort();
            resolve(reach);
        };
        const giveUp = () => finish({ answered: false, error: refused ?? new GaiaNetworkError('/api/health', new Error('no answer in time')) });
        const later = (ms: number, run: () => void) => {
            const timer = setTimeout(() => {
                timers.delete(timer);
                run();
            }, ms);
            timers.add(timer);
        };
        const weigh = () => {
            if (done) return;
            const elapsed = Date.now() - startedAt;
            const route = useRouteChoiceStore.getState();
            const settling = justChosen || routeUndecided(route);
            const refusedForGood = refused !== null && (!retry || route.last === 'unreachable');
            if (elapsed < REACH_MAX_MS && (settling || (elapsed < REACH_LIMIT_MS && !refusedForGood))) return;
            giveUp();
            lookForRoute();
        };
        const ask = () => {
            client.health({ signal: request.signal }).then(
                () => finish({ answered: true }),
                (err: unknown) => {
                    if (done) return;
                    if (!(err instanceof GaiaNetworkError)) return finish({ answered: true });
                    refused = err;
                    weigh();
                    if (!done) later(REACH_RETRY_MS, ask);
                },
            );
        };

        const unsubscribe = useRouteChoiceStore.subscribe((s) => {
            // The app is about to move to the chosen address, which restarts this check.
            justChosen = !s.choosing && s.last === 'chosen';
            weigh();
        });
        if (signal?.aborted) return giveUp();
        signal?.addEventListener('abort', giveUp);
        later(REACH_LIMIT_MS, weigh);
        later(REACH_MAX_MS, weigh);
        ask();
    });
}
