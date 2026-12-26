// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ApiError } from '@webui/services/apiErrors';
import { isKeyRefusal, requestErrorParam, requestErrorText } from '@webui/utils/requestErrors.core';
import type { Say } from '@webui/i18n/registry';
import { classifyChatError, failureRecordId, type ChatErrorInfo } from '@webui/utils/streamErrors.core';

import {
    GaiaApiError,
    GaiaAuthError,
    GaiaConfigError,
    GaiaNetworkError,
    GaiaStreamError,
    GaiaTurnError,
    GaiaUnreachableError,
    type GaiaError,
} from '@/api/errors';
import { describeError, describeErrorWith, type Translate } from '@/i18n/useT';

/** The web client's shape of the same failure, which the shared classifiers read. */
function webError(error: GaiaError): Error {
    if (error instanceof GaiaTurnError) return new Error(error.detail);
    if (error instanceof GaiaApiError) return new ApiError(error.message, error.status, error.detail, null);
    if (error instanceof GaiaNetworkError) return new TypeError('Failed to fetch');
    return new Error(error.message);
}

/** A failed turn in plain words with a next step: the web UI's `chatError.*` text, and what kind of failure it is. */
export function chatErrorInfo(error: GaiaError, t: Translate): ChatErrorInfo {
    // These carry their own text: pairing, setup, and a lost view of a turn that may still finish on the PC.
    if (error instanceof GaiaStreamError || error instanceof GaiaUnreachableError || error instanceof GaiaConfigError || error instanceof GaiaAuthError) {
        return { kind: 'stream', text: describeError(error, t) };
    }
    return classifyChatError(webError(error), t);
}

/** The title of the GitHub report the web UI prefills for an unexpected error. */
export function reportTitle(error: GaiaError): string {
    return (webError(error).message || '').slice(0, 80);
}

/** Whether the error names the problem report GAIA saved on the PC for it. */
export function namesFailureRecord(error: GaiaError): boolean {
    return failureRecordId(webError(error).message || '') !== null;
}

/** Why a request (such as a stop) failed, as one line. */
export function requestFailureText(error: GaiaError, t: Translate): string {
    return error instanceof GaiaConfigError || error instanceof GaiaAuthError ? describeError(error, t) : requestErrorText(webError(error), t);
}

/** A key the provider refused, in the person's language; retyping fixes it, so show it amber. Null for any other failure. */
export function keyRefusalText(error: unknown, t: Translate): string | null {
    if (!(error instanceof GaiaApiError)) return null;
    const web = webError(error);
    return isKeyRefusal(web) ? requestErrorText(web, t) : null;
}

/** `requestFailureText` for a `{param}` inside `t.compose`, so each language half fills its own wording. */
export function requestFailureWith(error: GaiaError, say: Say): string {
    if (error instanceof GaiaConfigError || error instanceof GaiaAuthError) return describeErrorWith(error, say);
    const reason = requestErrorParam(webError(error));
    return typeof reason === 'object' ? say(reason.ref, reason.params) : String(reason);
}

/** The PC's own words for a failed request or turn (never our translated wording), for a detail line; undefined when there are none. */
export function requestFailureServerText(error: unknown): string | undefined {
    if (error instanceof GaiaApiError || error instanceof GaiaTurnError) {
        if (typeof requestErrorParam(webError(error)) === 'object') return undefined;
        return error.detail || undefined;
    }
    return undefined;
}

/** A stream failure leaves the answer possibly still running on the PC, so asking again would ask twice. */
export function mayStillFinish(error: GaiaError): boolean {
    return error instanceof GaiaStreamError;
}

/** The turn failed because the model server took no connection. */
export function isModelServerDown(error: GaiaError, t: Translate): boolean {
    return classifyChatError(webError(error), t).kind === 'model_server';
}
