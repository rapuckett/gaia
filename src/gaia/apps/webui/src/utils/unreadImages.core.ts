// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The images a run GAIA did on its own left out, from the result's own field (`gaia/ui/unread_images.py`), in the app's language. */

import { ref, type MessageRef, type Say } from '../i18n/registry';
import type { Translate } from '../i18n/translator';
import type { UnreadImages, UnreadImagesItem } from '../types';

/** Where the PC's image model is picked, by the settings' own names. */
export const readingImagesPath = (): MessageRef => ref('unreadImages.path', { settings: ref('settings.title'), group: ref('settings.group.models'), page: ref('setup.job.vision') });

/** Where the PC's app updates GAIA. */
const updatesPath = (): MessageRef => ref('unreadImages.path', { settings: ref('settings.title'), group: ref('settings.section.general'), page: ref('update.settings.title') });

const KINDS = ['not_picked', 'file_rule', 'update', 'maybe'];

function sentence(item: UnreadImagesItem, say: Say, code: string): string {
    const names = item.files.join(', ') + (item.more ? ', …' : '');
    const path = readingImagesPath();
    switch (item.kind) {
        case 'maybe':
            return say('unreadImages.maybe', { path });
        case 'file_rule':
            return say('unreadImages.fileRule', { names });
        case 'update':
            return say('unreadImages.update', { names, path: updatesPath() });
        default:
            return item.provider
                // "the AMD LLM Gateway" keeps its article in English only.
                ? say('unreadImages.toProvider', { names, provider: code === 'en' ? item.provider : item.provider.replace(/^the /, ''), path })
                : say('unreadImages.unplaced', { names, path });
    }
}

function noteOf(t: Translate, notice: UnreadImages): string {
    // A newer PC's reason this app has no words for: the PC's own.
    if (notice.items.some((item) => !KINDS.includes(item.kind))) return notice.text;
    const note = t.compose((say, code) => notice.items.map((item) => sentence(item, say, code)).join(' '));
    // A label's soft hyphens have no place in a sentence that is also copied and read aloud.
    return note.replace(/\u00AD/g, '');
}

export interface SplitUnreadImages {
    /** The result without the PC's sentences. */
    body: string;
    note: string;
    /** The reading-images setting decides about at least one of them. */
    setting: boolean;
    /** At least one can be read again in Documents. */
    documents: boolean;
}

/** *text* around the PC's sentences; all of it before them when it doesn't hold them. */
function around(text: string, said: string): [string, string] {
    const at = said ? text.lastIndexOf(said) : -1;
    return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + said.length)];
}

/** A result and its notice apart. Null without the field, whatever the text says: only the PC's own report is a notice. */
export function splitUnreadImages(t: Translate, text: string, notice: UnreadImages | null | undefined): SplitUnreadImages | null {
    if (!notice?.items.length) return null;
    const [before, after] = around(text, notice.text);
    return {
        body: [before.trimEnd(), after.trim()].filter(Boolean).join(' '),
        note: noteOf(t, notice),
        setting: notice.items.some((item) => item.kind === 'not_picked' || item.kind === 'maybe'),
        documents: notice.items.some((item) => item.kind === 'file_rule'),
    };
}

/** *text* with the PC's sentences in the app's language, for a place that shows plain text. */
export function localizeUnreadImages(t: Translate, text: string, notice: UnreadImages | null | undefined): string {
    if (!notice?.items.length) return text;
    const [before, after] = around(text, notice.text);
    const note = noteOf(t, notice);
    return text.includes(notice.text) ? `${before}${note}${after}` : [text.trimEnd(), note].filter(Boolean).join('\n\n');
}
