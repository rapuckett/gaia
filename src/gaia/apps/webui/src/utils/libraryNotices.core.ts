// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ref, type MessageKey, type Params } from '../i18n/registry';
import type { Translate } from '../i18n/translator';
import type { LibraryNotice as WireNotice, LibraryNoticeReason as WireReason } from '../types/api.gen';

/** What a documents-library notice can say; `LibraryNoticeKey` in src/gaia/ui/models.py. */
export const LIBRARY_NOTICE_KEYS = ['library.copied', 'library.sameContent', 'library.notAdded'] as const satisfies readonly MessageKey[];

/** Why a file couldn't go in; `LibraryReasonKey` in src/gaia/ui/models.py. */
export const LIBRARY_REASON_KEYS = [
    'library.reason.unsupportedType',
    'library.reason.noExtension',
    'library.reason.notFound',
    'library.reason.isFolder',
    'library.reason.notAllowed',
    'library.reason.unreadable',
    'library.reason.diskFull',
    'library.reason.fileError',
    'library.reason.databaseError',
] as const satisfies readonly MessageKey[];

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
// tsc fails here when the backend's key sets and these lists drift apart.
const keysMatchBackend: Same<(typeof LIBRARY_NOTICE_KEYS)[number], WireNotice['key']> & Same<(typeof LIBRARY_REASON_KEYS)[number], WireReason['ref']> = true;
void keysMatchBackend;

export interface LibraryNoticeReason {
    ref: string;
    params?: { [name: string]: string | undefined };
}

export interface StructuredLibraryNotice {
    key: string;
    params?: { [name: string]: string | LibraryNoticeReason | undefined };
}

/** A plain string is a notice saved before notices had keys; it shows as it was saved. */
export type LibraryNotice = string | StructuredLibraryNotice;

const NOTICE_KEYS: ReadonlySet<string> = new Set(LIBRARY_NOTICE_KEYS);
const REASON_KEYS: ReadonlySet<string> = new Set(LIBRARY_REASON_KEYS);

/** A notice this build can't say: tests fail on it, a running app logs it and shows the raw key. */
function unknownNotice(problem: string, shown: string): string {
    const message = `${problem} Add it to LIBRARY_NOTICE_KEYS / LIBRARY_REASON_KEYS and every locale.`; // english: developer error, never shown to users
    const env = (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV;
    if (env === 'test') throw new Error(message);
    console.error(message);
    return shown;
}

/**
 * A library notice in the chosen language. `mark` wraps each name, path and
 * extension, so a renderer can draw them left to right (see `markLtr`).
 */
export function libraryNoticeText(t: Translate, notice: LibraryNotice, mark: (text: string) => string = (text) => text): string {
    if (typeof notice === 'string') return notice;
    if (!NOTICE_KEYS.has(notice.key)) return unknownNotice(`Unknown library notice key "${notice.key}".`, notice.key); // english: developer error, never shown to users
    const params: Record<string, Params[string]> = {};
    for (const [name, value] of Object.entries(notice.params ?? {})) {
        if (value === undefined) continue;
        if (typeof value === 'string') {
            params[name] = mark(value);
            continue;
        }
        if (!REASON_KEYS.has(value.ref)) return unknownNotice(`Unknown library notice reason "${value.ref}".`, value.ref); // english: developer error, never shown to users
        const reasonParams: Record<string, string> = {};
        for (const [k, v] of Object.entries(value.params ?? {})) if (v !== undefined) reasonParams[k] = mark(v);
        params[name] = ref(value.ref as MessageKey, reasonParams);
    }
    return t(notice.key as MessageKey, params);
}

/** A notice as one comparable string, for React keys. */
export function libraryNoticeId(notice: LibraryNotice): string {
    return typeof notice === 'string' ? notice : JSON.stringify(notice);
}
