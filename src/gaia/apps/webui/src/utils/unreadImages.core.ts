// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** What a run GAIA did on its own says of the images it left out (`gaia/ui/unread_images.py`), in the app's language; a test pins the English. */

import { ref, type MessageRef } from '../i18n/registry';
import type { Translate } from '../i18n/translator';

const TO_PROVIDER = /Images GAIA didn't read: (.+?)\. When GAIA works on its own, it sends images to (.+?) only if you choose a model from \2 in Settings › Models › Reading images\./;
const UNPLACED = /Images GAIA didn't read: (.+?)\. When GAIA works on its own, it sends images to a model it can't place only if you choose that model in Settings › Models › Reading images\./;

/** Where the PC's image model is picked, by the settings' own names. */
export const readingImagesPath = (): MessageRef => ref('unreadImages.path', { settings: ref('settings.title'), group: ref('settings.group.models'), page: ref('setup.job.vision') });

function find(t: Translate, text: string): { at: number; said: string; note: string } | null {
    const placed = TO_PROVIDER.exec(text);
    const hit = placed ?? UNPLACED.exec(text);
    if (!hit) return null;
    const path = readingImagesPath();
    const note = t.compose((say, code) => placed
        // "the AMD LLM Gateway" keeps its article in English only.
        ? say('unreadImages.toProvider', { names: placed[1], provider: code === 'en' ? placed[2] : placed[2].replace(/^the /, ''), path })
        : say('unreadImages.unplaced', { names: hit[1], path }));
    // A label's soft hyphens have no place in a sentence that is also copied and read aloud.
    return { at: hit.index, said: hit[0], note: note.replace(/\u00AD/g, '') };
}

/** *text* with its sentences about unread images in the app's language; any other text comes back as written. */
export function localizeUnreadImages(t: Translate, text: string): string {
    const hit = find(t, text);
    return hit ? text.slice(0, hit.at) + hit.note + text.slice(hit.at + hit.said.length) : text;
}

/** A result ending in those sentences, apart from them, so an app can show them as a notice; null when it has none. */
export function splitUnreadImages(t: Translate, text: string): { body: string; note: string } | null {
    const hit = find(t, text);
    if (!hit || text.slice(hit.at + hit.said.length).trim()) return null;
    return { body: text.slice(0, hit.at).trimEnd(), note: hit.note };
}
