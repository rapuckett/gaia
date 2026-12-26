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

/** The name in a sentence; `joined` adds word joiners so a phone, which has no CSS, keeps it on one line. */
function wholeName(lost: LostModel, max: number, joined: boolean): string {
    const name = lostModelName(lost, max);
    return isolate(joined ? name.replace(/-/g, '-\u2060') : name, 'ltr');
}

/** What happened and the next step. The web keeps the name whole with CSS (`LostModelText`). */
export function lostModelText(t: Translate, lost: LostModel, full = false): string {
    return sentence(t, lost, full, false);
}

/** The name as `lostModelText` embeds it, so a renderer can find it in the sentence. */
export function lostModelNameInText(lost: LostModel, full = false): string {
    return wholeName(lost, full ? Infinity : LOST_NAME_SENTENCE, false);
}

/** The same sentence with word joiners in the name, for the phone. */
export function lostModelTextJoined(t: Translate, lost: LostModel, full = false): string {
    return sentence(t, lost, full, true);
}

function sentence(t: Translate, lost: LostModel, full: boolean, joined: boolean): string {
    const { reason_code: code, provider_name: provider } = lost;
    const name = wholeName(lost, full ? Infinity : LOST_NAME_SENTENCE, joined);
    if (code === 'not_found') return t('model.lost.not_found', { name });
    return provider ? t(`model.lost.${code}`, { name, provider }) : isolate(lost.message, 'ltr');
}

/** The same in a few words, for a chip or the sidebar. */
export function lostModelShort(t: Translate, lost: LostModel): string {
    if (lost.reason_code === 'not_found') return t.bare('model.lost.short.not_found');
    return t.bare(lost.reason_code === 'not_offered' ? 'model.lost.short.not_offered' : 'model.lost.short.provider_gone');
}
