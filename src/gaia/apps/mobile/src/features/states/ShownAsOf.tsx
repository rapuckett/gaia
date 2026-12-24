// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Values a page read before the PC went away stay on it; one line says as of when.

import { hashKey, QueryClient, QueryClientContext, useQueryClient } from '@tanstack/react-query';
import { createContext, use, useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';

import { queryKeys } from '@/data/queries';
import { agoPhrase } from '@/features/unreachable/lastConnectedText';
import { useT } from '@/i18n/useT';
import { useWaitsForPc } from '@/state/pcReach';
import { Presence, Text } from '@/ui';

const TICK_MS = 15_000;
// Read in the background for every screen, and none of its values are a page's own.
const NOT_A_PAGE_VALUE = new Set([hashKey(queryKeys.systemStatus)]);

const PageReadsContext = createContext<ReadonlySet<string> | null>(null);

/** Notes every query the page below reads, so no page has to list them. */
export function PageReads({ children }: { children: ReactNode }) {
    const app = useQueryClient();
    const [{ client, hashes }] = useState(() => {
        const read = new Set<string>();
        const page = new QueryClient({ queryCache: app.getQueryCache(), mutationCache: app.getMutationCache(), defaultOptions: app.getDefaultOptions() });
        // The app's client resolves the options, so its per-key defaults still apply.
        page.defaultQueryOptions = ((options: Parameters<QueryClient['defaultQueryOptions']>[0]) => {
            const resolved = app.defaultQueryOptions(options);
            read.add(resolved.queryHash);
            return resolved;
        }) as QueryClient['defaultQueryOptions'];
        return { client: page, hashes: read };
    });
    return (
        <QueryClientContext.Provider value={client}>
            <PageReadsContext value={hashes}>{children}</PageReadsContext>
        </QueryClientContext.Provider>
    );
}

/** "Shown as of 5 minutes ago": the oldest of the page's reads, while the PC is away. Nothing when the page holds no value. */
export function ShownAsOf() {
    const away = useWaitsForPc();
    const hashes = use(PageReadsContext);
    const cache = useQueryClient().getQueryCache();
    const subscribe = useCallback((changed: () => void) => cache.subscribe(changed), [cache]);
    const oldest = useSyncExternalStore(subscribe, () => {
        let at = 0;
        for (const hash of hashes ?? []) {
            const query = NOT_A_PAGE_VALUE.has(hash) ? undefined : cache.get(hash);
            // A range or filter left behind still has its cache entry, but nothing shows it.
            const read = query && query.getObserversCount() > 0 ? query.state.dataUpdatedAt : 0;
            if (read > 0 && (at === 0 || read < at)) at = read;
        }
        return at;
    });
    const shown = away && oldest > 0;
    return (
        <Presence show={shown} kind="height">
            <AsOfText at={oldest} />
        </Presence>
    );
}

/** Mounted with the line, so its clock starts then. */
function AsOfText({ at }: { at: number }) {
    const t = useT();
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), TICK_MS);
        return () => clearInterval(timer);
    }, []);
    return (
        <Text role="label" tone="muted" align="center" testID="shown-as-of">
            {t.compose((say, code) => say('mobileApp.unreachable.asOf', { time: agoPhrase(say, code, at, now) }))}
        </Text>
    );
}
