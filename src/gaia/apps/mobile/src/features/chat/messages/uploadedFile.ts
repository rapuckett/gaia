// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, useState } from 'react';

import { UI_HEADERS } from '@/api/constants';
import { platformFetch } from '@/platform/fetch';
import { useConnectionStore } from '@/state/connection';

import { UPLOAD_PATH } from './uploadedImage';

/** The first part of a file is enough to read; the PC's preview stops at the same size. */
export const PREVIEW_BYTES = 200_000;

export type UploadedFileState =
    | { status: 'loading' }
    | { status: 'failed'; detail?: string }
    | { status: 'none' }
    | { status: 'text'; text: string; cut: boolean };

export type UploadedFileLoader = (path: string) => Promise<{ bytes: Uint8Array; cut: boolean }>;

/** Dev scenes and tests swap in a loader; the app reads from the paired PC. */
export const UploadedFileLoaderContext = createContext<UploadedFileLoader | null>(null);

async function fetchUpload(baseUrl: string, token: string | null | undefined, path: string): Promise<{ bytes: Uint8Array; cut: boolean }> {
    const res = await platformFetch(`${baseUrl.replace(/\/+$/, '')}${path}`, { headers: { ...UI_HEADERS, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    if (!res.ok) throw new Error(`GAIA answered ${res.status} for the attached file`);
    if (!res.body) {
        const all = new TextEncoder().encode(await res.text());
        return { bytes: all.subarray(0, PREVIEW_BYTES), cut: all.length > PREVIEW_BYTES };
    }
    const reader = res.body.getReader();
    const bytes = new Uint8Array(PREVIEW_BYTES);
    let size = 0;
    let cut = false;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const room = PREVIEW_BYTES - size;
        bytes.set(value.subarray(0, room), size);
        size += Math.min(value.length, room);
        if (value.length > room) {
            cut = true;
            await reader.cancel();
            break;
        }
    }
    return { bytes: bytes.subarray(0, size), cut };
}

/** The first part of a file as text, or `none` for a file that isn't text (a PDF, an Office file). */
export function readUploadedText(bytes: Uint8Array, cut: boolean): UploadedFileState {
    // A stream can stop mid-character; `stream` keeps that tail from becoming a replacement character.
    const text = new TextDecoder('utf-8').decode(bytes, { stream: cut });
    return /[\u0000�]/.test(text) ? { status: 'none' } : { status: 'text', text, cut };
}

/** An attached file's first part, read from the PC; `retry` reads it again after a failure. */
export function useUploadedFile(path: string): { state: UploadedFileState; retry: () => void } {
    const loader = useContext(UploadedFileLoaderContext);
    const connection = useConnectionStore((s) => s.connection);
    const baseUrl = connection?.baseUrl;
    const token = connection?.token;
    const [loaded, setLoaded] = useState<{ path: string; state: UploadedFileState } | null>(null);
    const [attempt, setAttempt] = useState(0);
    const valid = UPLOAD_PATH.test(path);
    useEffect(() => {
        if (!valid || (!loader && !baseUrl)) return;
        let live = true;
        (loader ? loader(path) : fetchUpload(baseUrl as string, token, path)).then(
            ({ bytes, cut }) => live && setLoaded({ path, state: readUploadedText(bytes, cut) }),
            (e: unknown) => {
                if (live) setLoaded({ path, state: { status: 'failed', detail: e instanceof Error ? e.message : String(e) } });
            },
        );
        return () => {
            live = false;
        };
    }, [valid, loader, baseUrl, token, path, attempt]);
    const retry = () => {
        setLoaded(null);
        setAttempt((n) => n + 1);
    };
    if (!valid || (!loader && !baseUrl)) return { state: { status: 'failed' }, retry };
    return { state: loaded?.path === path ? loaded.state : { status: 'loading' }, retry };
}
