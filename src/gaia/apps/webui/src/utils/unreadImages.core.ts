// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** What a run GAIA did on its own says of the images it left out (`gaia/ui/unread_images.py`), in the app's language; a test pins the English. */

import { ref, type MessageRef } from '../i18n/registry';
import type { Translate } from '../i18n/translator';

const TO_PROVIDER = /Images GAIA didn't read: (.+?)\. They would have gone to (.+?)\. When GAIA works on its own, it sends images there only if you chose that model in Settings, under Reading images\./;
const UNPLACED = /Images GAIA didn't read: (.+?)\. GAIA can't tell where the model that reads images runs\. When GAIA works on its own, it sends images to that model only if you chose it in Settings, under Reading images\./;

function find(text: string): { at: number; said: string; message: MessageRef } | null {
    const placed = TO_PROVIDER.exec(text);
    if (placed) return { at: placed.index, said: placed[0], message: ref('unreadImages.toProvider', { names: placed[1], provider: placed[2] }) };
    const unplaced = UNPLACED.exec(text);
    return unplaced && { at: unplaced.index, said: unplaced[0], message: ref('unreadImages.unplaced', { names: unplaced[1] }) };
}

/** *text* with its sentences about unread images in the app's language; any other text comes back as written. */
export function localizeUnreadImages(t: Translate, text: string): string {
    const hit = find(text);
    return hit ? text.slice(0, hit.at) + t(hit.message.ref, hit.message.params) + text.slice(hit.at + hit.said.length) : text;
}

/** A result ending in those sentences, apart from them, so a shortened result still shows them; null when it has none. */
export function splitUnreadImages(t: Translate, text: string): { body: string; note: string } | null {
    const hit = find(text);
    if (!hit || text.slice(hit.at + hit.said.length).trim()) return null;
    return { body: text.slice(0, hit.at).trimEnd(), note: t(hit.message.ref, hit.message.params) };
}
