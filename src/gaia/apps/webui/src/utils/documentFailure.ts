// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { Translate } from '../i18n/translator';

/**
 * Why a document failed when the model server, not the file, was the problem,
 * or null for any other failure. The server's own error stays in the log.
 */
export function serverFailureText(kind: string | null | undefined, t: Translate): string | null {
    if (kind === 'model_server_down') return t('docs.serverDown');
    if (kind === 'model_server_busy') return t('docs.serverBusy');
    if (kind === 'model_server_failed') return t('docs.serverFailed');
    return null;
}

/** True when GAIA retries the document by itself once the model server is back; a busy one waits on the user's Retry. */
export function waitsForServerReturn(kind: string | null | undefined): boolean {
    return kind === 'model_server_down';
}

/** True when the model server was busy or failed on the document, so it waits on the user's Retry. */
export function needsRetry(kind: string | null | undefined): boolean {
    return kind === 'model_server_busy' || kind === 'model_server_failed';
}

/** The "couldn't be added" line for a model-server failure, or null for any other failure. */
export function serverNotAddedText(kind: string | null | undefined, name: string, t: Translate): string | null {
    if (kind === 'model_server_down') return t('docs.notAddedServer', { name });
    if (kind === 'model_server_busy') return t('docs.notAddedServerBusy', { name });
    if (kind === 'model_server_failed') return t('docs.notAddedServerFailed', { name });
    return null;
}

/** What the PC sends a paired device in place of a document's real error (INDEX_FAILURE_AWAY in src/gaia/ui/utils.py). */
export const INDEX_FAILURE_AWAY = "could not be indexed; see the PC's server logs";

/** True for the PC's stand-in sentence, bare or after a folder file's "<name>: ". */
export function isStandInFailure(text: string | null | undefined): boolean {
    const line = text?.trim();
    return !!line && (line === INDEX_FAILURE_AWAY || line.endsWith(`: ${INDEX_FAILURE_AWAY}`));
}
