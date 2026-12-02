// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';

import type { DocumentContent, DocumentEvent } from '@/api/client.types';
import { useGaiaClient } from '@/data/GaiaClientProvider';

export type LoadedDocument =
    | { state: 'loading' }
    | { state: 'ready'; doc: DocumentContent }
    | { state: 'deleted'; doc: DocumentContent }
    | { state: 'failed'; error: unknown };

/** Wait before following a dropped change stream again. */
export const WATCH_RETRY_MS = 2000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
}

/** One of a chat's documents as it is on the PC: read on open, read again when `refresh` changes or the PC reports the file changed, and followed while it stays readable. */
export function useArtifact(sessionId: string, path: string, refresh: string | number) {
    const client = useGaiaClient();
    const [loaded, setLoadedState] = useState<LoadedDocument>({ state: 'loading' });
    const loadedRef = useRef(loaded);
    const [reads, setReads] = useState(0);
    const setLoaded = (next: LoadedDocument) => {
        loadedRef.current = next;
        setLoadedState(next);
    };

    useEffect(() => {
        if (!client) return;
        // A read that failed, such as one made before the file existed, starts over without its error.
        if (loadedRef.current.state === 'failed') setLoaded({ state: 'loading' });
        const ctl = new AbortController();
        client.readArtifact(sessionId, path, { signal: ctl.signal }).then(
            (doc) => {
                if (!ctl.signal.aborted) setLoaded({ state: 'ready', doc });
            },
            (error: unknown) => {
                if (ctl.signal.aborted) return;
                console.warn('Could not open the document', error);
                setLoaded({ state: 'failed', error });
            },
        );
        return () => ctl.abort();
    }, [client, sessionId, path, refresh, reads]);

    const watched = loaded.state === 'ready' || loaded.state === 'deleted';
    useEffect(() => {
        if (!client || !watched) return;
        const ctl = new AbortController();
        const onEvent = (event: DocumentEvent) => {
            const cur = loadedRef.current;
            if (cur.state !== 'ready' && cur.state !== 'deleted') return;
            if (event.type === 'deleted') {
                setLoaded({ state: 'deleted', doc: cur.doc });
            } else if (event.type === 'error') {
                // The file can't be read any more; reading it again says why.
                setReads((n) => n + 1);
            } else if (cur.state === 'deleted' || event.version !== cur.doc.version) {
                setReads((n) => n + 1);
            }
        };
        void (async () => {
            while (!ctl.signal.aborted) {
                try {
                    for await (const event of client.watchArtifact(sessionId, path, { signal: ctl.signal })) {
                        onEvent(event);
                        if (event.type === 'error') return;
                    }
                    return;
                } catch (error) {
                    if (ctl.signal.aborted) return;
                    console.warn('Lost the watch on a document; following it again', error);
                }
                await pause(WATCH_RETRY_MS, ctl.signal);
            }
        })();
        return () => ctl.abort();
    }, [client, sessionId, path, watched]);

    return {
        loaded,
        retry: () => {
            setLoaded({ state: 'loading' });
            setReads((n) => n + 1);
        },
    };
}
