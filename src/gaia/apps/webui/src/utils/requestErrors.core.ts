// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ApiError, fileRefusalRef } from '../services/apiErrors';
import { ref, type MessageRef, type Param } from '../i18n/registry';
import type { Translate } from '../i18n/translator';
import { diskFullRef } from './diskFull.core';

const NETWORK_ERROR_RE = /failed to fetch|networkerror|load failed/i;

/** The backend's refusal to add a document while Document search is off under Settings › Abilities. */
export const DOCUMENTS_OFF = 'features_documents_off';

/** A keyed cloud provider listed no models on refresh: a wrong key or a provider that didn't answer. */
export const CLOUD_NO_MODELS = 'cloud_no_models';

/** Whether a model refresh failed because the provider listed no models. */
export function isCloudNoModels(err: unknown): boolean {
    return err instanceof ApiError && err.reason === CLOUD_NO_MODELS;
}

/** The backend's line when a provider lists no models for the key (providers.py, _list_outage_detail). */
const KEY_REFUSED_RE = /^(.+) did not accept that key \(no models were discovered\)\. Check the key and try again\.$/;

/** The backend's line when a provider answers 401 or 403 to the key (providers.py, the auth error). */
const KEY_REJECTED_RE = /^(.+) rejected the key\. Check it and try again\.$/;

/** A refusal of the API key the person can fix by retyping it: shown amber, never as a failure. */
export function isKeyRefusal(err: unknown): boolean {
    return err instanceof ApiError && (KEY_REFUSED_RE.test(err.detail) || KEY_REJECTED_RE.test(err.detail));
}

const UNDO_REFUSAL_KEYS = {
    undo_outside_folders: 'changes.undoOutsideFolders',
    undo_force_on_pc: 'changes.undoForceOnPc',
    undo_unsafe_record: 'changes.undoUnsafeRecord',
} as const;

/** The backend's refusal of an undo (403 from a paired device, 409 for a record it won't act on) as a message reference. */
export function undoRefusalRef(err: unknown): MessageRef | null {
    if (!(err instanceof ApiError) || err.reason === null || !Object.prototype.hasOwnProperty.call(UNDO_REFUSAL_KEYS, err.reason)) return null;
    const key = UNDO_REFUSAL_KEYS[err.reason as keyof typeof UNDO_REFUSAL_KEYS];
    return key === 'changes.undoUnsafeRecord' ? ref(key, { review: ref('changes.label') }) : ref(key);
}

/** An undo refused with nothing changed, which the person can finish another way: shown amber, never as a failure. */
export function isUndoFixable(err: unknown): boolean {
    return undoRefusalRef(err) !== null;
}

/** fetch() could not reach GAIA at all: its process is gone or not listening. */
export function isNetworkError(err: unknown): boolean {
    return err instanceof TypeError && NETWORK_ERROR_RE.test(err.message);
}

/** Why a request failed, as an `{error}` param: never the browser's raw "Failed to fetch". */
export function requestErrorParam(err: unknown): Param {
    if (isNetworkError(err)) return ref('request.gaiaUnreachable');
    const undoRefusal = undoRefusalRef(err);
    if (undoRefusal) return undoRefusal;
    if (err instanceof ApiError) {
        // The shared backend also serves the CLI and TUI, where its command
        // remedy is correct. The Agent UI has its own Local only switch, so do
        // not reflect that CLI-only instruction back into this surface.
        if (/\blocal only is on\b/i.test(err.detail)) return ref('settings.privacy.localOnlyBlocked');
        const refused = KEY_REFUSED_RE.exec(err.detail);
        if (refused) return ref('request.keyRefused', { name: refused[1] });
        const rejected = KEY_REJECTED_RE.exec(err.detail);
        if (rejected) return ref('request.keyRejected', { name: rejected[1] });
        if (err.reason === DOCUMENTS_OFF) return ref('docs.offInFeatures');
        if (err.httpStatus === 403) {
            const refusal = fileRefusalRef(err.body);
            if (refusal) return refusal;
        }
        return diskFullRef(err.detail) ?? (err.detail || err.message);
    }
    const text = err instanceof Error ? err.message : String(err);
    return diskFullRef(text) ?? text;
}

/** The same reason as a line of its own. */
export function requestErrorText(err: unknown, t: Translate): string {
    const reason = requestErrorParam(err);
    return typeof reason === 'object' ? t(reason.ref, reason.params) : String(reason);
}
