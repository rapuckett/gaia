// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '@webui/i18n/registry';

import { GaiaApiError } from '@/api/errors';
import { describeHttpFailure, type Translate } from '@/i18n/useT';

/** Why the PC won't show a document, by the `status` it sends. */
const REFUSALS: Record<string, MessageKey> = {
    not_in_chat: 'docPane.error.notInChat',
    gone: 'docPane.error.gone',
    too_large: 'docPane.error.tooLarge',
    not_text: 'docPane.error.notText',
    protected: 'docPane.error.protected',
    symlink: 'docPane.error.symlink',
    outside: 'docPane.error.outside',
    unreadable: 'docPane.error.unreadable',
    bad_path: 'docPane.error.badPath',
    locked: 'docPane.error.locked',
    save_failed: 'docPane.error.saveFailed',
    read_only_encoding: 'docPane.readOnly.encoding',
    read_only_hard_link: 'docPane.readOnly.hard_link',
};

/** Refusals a retry can't change; the others, and a dropped connection, may pass. */
const FINAL = new Set(['too_large', 'not_text', 'protected', 'symlink', 'outside', 'bad_path', 'not_in_chat']);

/** A document that can't be shown, as a plain sentence; the PC's own words go on the detail line when this app has no specific sentence for them. `retry` is false where trying again can't help. */
export function documentFailure(error: unknown, t: Translate): { text: string; detail?: string; retry: boolean } {
    const status = error instanceof GaiaApiError ? error.body?.status : undefined;
    const key = typeof status === 'string' ? REFUSALS[status] : undefined;
    if (key) return { text: t(key), retry: !FINAL.has(status as string) };
    if (error instanceof GaiaApiError) return { text: t('mobileApp.plain.docPane.error.other'), detail: error.detail || undefined, retry: true };
    return { ...describeHttpFailure(error, t), retry: true };
}

/** Why a save didn't reach the PC, in the PC pane's words; the PC's own text only on the detail line, and a dropped connection said plainly. */
export function saveFailure(error: unknown, t: Translate): { text: string; detail?: string } {
    const status = error instanceof GaiaApiError ? error.body?.status : undefined;
    const key = typeof status === 'string' ? REFUSALS[status] : undefined;
    if (key) return { text: t(key) };
    if (error instanceof GaiaApiError) return { text: t('docPane.error.saveFailed'), detail: error.detail || undefined };
    return describeHttpFailure(error, t);
}
