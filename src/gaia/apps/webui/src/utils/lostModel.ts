// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Words for a picked model that is gone, so no surface calls it local or in use. */

import { isolate } from '../i18n/registry';
import type { Translate } from '../i18n/useT';
import type { LostModel } from '../types';
import { shortModelName } from './modelList.core';

/** Longest name a chip or picker row shows, and one in a sentence; the title keeps the whole name. */
export const LOST_NAME_CHIP = 32;
export const LOST_NAME_SENTENCE = 40;

function cut(name: string, max: number): string {
    return name.length > max ? `${name.slice(0, max - 1)}\u2026` : name;
}

/** The name a person reads: the display name, else an id's last segment, cut at `max` (none: whole). */
export function lostModelName(lost: LostModel, max = Infinity): string {
    return cut(shortModelName(lost.name), max);
}

/** A name that stays on one line in a sentence, hyphens included. */
function wholeName(lost: LostModel, max: number): string {
    return isolate(lostModelName(lost, max).replace(/-/g, '-\u2060'), 'ltr');
}

/** What happened and the next step, as one sentence or two. */
export function lostModelText(t: Translate, lost: LostModel, full = false): string {
    const { reason_code: code, provider_name: provider } = lost;
    const name = wholeName(lost, full ? Infinity : LOST_NAME_SENTENCE);
    if (code === 'not_found') return t('model.lost.not_found', { name });
    return provider ? t(`model.lost.${code}`, { name, provider }) : isolate(lost.message, 'ltr');
}

/** The same in a few words, for a chip or the sidebar. */
export function lostModelShort(t: Translate, lost: LostModel): string {
    if (lost.reason_code === 'not_found') return t.bare('model.lost.short.not_found');
    return t.bare(lost.reason_code === 'not_offered' ? 'model.lost.short.not_offered' : 'model.lost.short.provider_gone');
}
