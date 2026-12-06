// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useRef, useState } from 'react';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import type { LogLineInfo, LogReadResponse, LogSourcesResponse } from '@/api/client.types';
import { LOG_FOLLOW_MS, LOG_GC_MS, LOG_KEEP_LINES, LOG_PAGE_LINES } from '@/api/constants';

import { useGaiaClient } from './GaiaClientProvider';
import { failedWithoutData, requireClient } from './queries';

/** The log groups the viewer offers, in the desktop's order. */
export const LOG_SOURCES = ['model_server', 'gaia', 'service', 'agent', 'desktop', 'other'] as const;
export type LogSource = (typeof LOG_SOURCES)[number];

/** Marks a query whose data is log text, so nothing may write it to storage; the app persists no queries today. */
export const LOG_QUERY_META = { sensitive: true } as const;

export const logKeys = {
    sources: ['logs', 'sources'] as const,
    read: (source: string, file: string | null) => ['logs', 'read', source, file] as const,
};

/**
 * What the viewer shows: the lines kept so far, and the PC's last answer about the log (its reason, file and so on).
 * `startCursor` is where the first line sits in the file and `moreBefore` says whether the file has lines ahead of it;
 * `pages` holds the sizes of the pages read back, newest first, so the view can keep each in its own block.
 */
export interface LogState {
    lines: LogLineInfo[];
    cursor: string | null;
    startCursor: string | null;
    moreBefore: boolean;
    pages: number[];
    read: LogReadResponse;
}

export const isProblem = (line: LogLineInfo) => line.severity === 'warning' || line.severity === 'error';

/** The next state after a read: a fresh read or a `reset` replaces the lines, a follow-up appends and keeps the newest `LOG_KEEP_LINES`. */
export function mergeLogRead(prev: LogState | undefined, res: LogReadResponse, fresh: boolean): LogState {
    const incoming = res.lines ?? [];
    const replace = fresh || !prev || !!res.reset;
    const all = replace ? incoming : [...prev.lines, ...incoming];
    const lines = all.slice(-LOG_KEEP_LINES);
    // Lines cut off the front leave `startCursor` pointing ahead of the first one kept; paging back from it would skip some.
    const cut = all.length > lines.length;
    // A follow-up read doesn't re-check the server, so keep what the fresh one found.
    // Lines the PC left out of a file read are one "Show earlier lines" away, so only a log that can't page back says "only the newest".
    const read: LogReadResponse = replace
        ? { ...res, dropped: res.more_before ? 0 : res.dropped }
        : { ...res, server_answering: res.server_answering ?? prev.read.server_answering, dropped: prev.read.dropped };
    return {
        lines,
        cursor: res.cursor ?? (replace ? null : prev.cursor),
        startCursor: replace ? (res.start_cursor ?? null) : cut ? null : prev.startCursor,
        moreBefore: replace ? !!res.more_before : cut ? false : prev.moreBefore,
        pages: replace ? [] : prev.pages,
        read,
    };
}

/** The state after reading back a page: its lines go in front, and past `LOG_KEEP_LINES` the newest are dropped. */
export function prependLogRead(prev: LogState, res: LogReadResponse): LogState {
    const incoming = res.lines ?? [];
    const all = [...incoming, ...prev.lines];
    const lines = all.slice(0, LOG_KEEP_LINES);
    const cut = all.length - lines.length;
    return {
        ...prev,
        lines,
        // Past the newest line kept, a follow-up from the old cursor would leave a gap, so the next read starts over.
        cursor: cut > 0 ? null : prev.cursor,
        startCursor: res.start_cursor ?? null,
        moreBefore: !!res.more_before,
        pages: incoming.length > 0 ? [incoming.length, ...prev.pages] : prev.pages,
        read: cut > 0 ? { ...prev.read, dropped: (prev.read.dropped ?? 0) + cut } : prev.read,
    };
}

export function useLogSources(enabled = true) {
    const client = useGaiaClient();
    return useQuery<LogSourcesResponse>({
        queryKey: logKeys.sources,
        enabled: enabled && client !== null,
        gcTime: LOG_GC_MS,
        meta: LOG_QUERY_META,
        queryFn: ({ signal }) => requireClient(client).getLogSources({ signal }),
    });
}

/**
 * One log, read from the PC and followed with its cursor while `follow` and `active` hold.
 * `refresh()` reads it again from the top. The text stays only in memory, for `LOG_GC_MS` after the screen closes.
 */
export function useLogRead(source: LogSource, file: string | null, { follow, active }: { follow: boolean; active: boolean }) {
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const key = logKeys.read(source, file);
    const restart = useRef(false);
    const query = useQuery<LogState>({
        queryKey: key,
        enabled: active && client !== null,
        gcTime: LOG_GC_MS,
        staleTime: 0,
        retry: false,
        meta: LOG_QUERY_META,
        queryFn: async ({ signal }) => {
            const prev = queryClient.getQueryData<LogState>(key);
            const fresh = restart.current || !prev?.cursor;
            restart.current = false;
            const res = await requireClient(client).readLog(source, { file, after: fresh ? null : prev?.cursor, limit: fresh ? LOG_PAGE_LINES : undefined }, { signal });
            return mergeLogRead(prev, res, fresh);
        },
        // Each poll would put a failed query with no data back to pending.
        refetchInterval: (q) => (follow && active && !failedWithoutData(q) ? LOG_FOLLOW_MS : false),
    });
    const { refetch } = query;
    const refresh = useCallback(() => {
        restart.current = true;
        return refetch();
    }, [refetch]);
    const [earlier, setEarlier] = useState<{ loading: boolean; error: unknown }>({ loading: false, error: null });
    const loading = useRef(false);
    /** Reads the page before the first line and puts it in front; a failure keeps the lines already shown. */
    const loadEarlier = useCallback(async () => {
        const prev = queryClient.getQueryData<LogState>(key);
        if (!prev?.moreBefore || !prev.startCursor || loading.current) return;
        loading.current = true;
        setEarlier({ loading: true, error: null });
        try {
            // A follow-up still in flight would write its lines over the page.
            await queryClient.cancelQueries({ queryKey: key });
            const res = await requireClient(client).readLog(source, { file, before: prev.startCursor, limit: LOG_PAGE_LINES });
            queryClient.setQueryData<LogState>(key, (cur) => prependLogRead(cur ?? prev, res));
            setEarlier({ loading: false, error: null });
        } catch (error) {
            setEarlier({ loading: false, error });
        } finally {
            loading.current = false;
        }
    }, [client, file, key, queryClient, source]);
    return { ...query, refresh, loadEarlier, loadingEarlier: earlier.loading, earlierError: earlier.error };
}
