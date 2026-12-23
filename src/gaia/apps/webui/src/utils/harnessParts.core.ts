// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '../i18n/registry';
import type { FeaturesChanged, HarnessPartId, HarnessParts, HarnessView } from '../types';

/** The parts that differ from the mode as it stands here (`base`), which is what the server keeps as overrides. */
export function overridesFor(view: Pick<HarnessView, 'part_ids' | 'base'>, parts: HarnessParts): Partial<HarnessParts> {
    return Object.fromEntries(view.part_ids.filter((p) => parts[p] !== view.base[p]).map((p) => [p, parts[p]]));
}

/** One sentence of a part's note: a message key and its params, for the caller to translate. */
export interface PartReason {
    key: MessageKey;
    params?: Record<string, string>;
}

/** Why a part is off when the user didn't turn it off, or that it is on but not reliable on the chat model. Empty for no note. */
export function partReasons(view: HarnessView, part: HarnessPartId): PartReason[] {
    const params = { model: view.chat_model ?? '' };
    const why = view.unreliable[part];
    const failure: PartReason[] = why ? [{ key: `features.unreliable.${why}`, params }] : [];
    if (view.parts[part]) return why ? [{ key: 'features.unreliable', params }, ...failure] : [];
    if (!view.auto || part in view.overrides) return [];
    return view.model_off.includes(part) ? [{ key: 'features.notOffered.all', params }, ...failure] : [{ key: 'features.offForMemory' }];
}

/** The parts a model switch turned on and off, without the one that is never told (the model server). */
export function toldParts(changed: Pick<FeaturesChanged, 'turned_on' | 'turned_off'> | null | undefined): { on: HarnessPartId[]; off: HarnessPartId[] } {
    const told = (parts: HarnessPartId[]) => parts.filter((part) => part !== 'full_model_server');
    return { on: told(changed?.turned_on ?? []), off: told(changed?.turned_off ?? []) };
}
