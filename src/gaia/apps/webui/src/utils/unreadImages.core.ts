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

/** The run never started, so what is said of it is its error, not a notice under its answer. */
const NOT_RUN = ['not_run', 'not_run_files'];
const KINDS = ['not_picked', 'file_rule', 'update', 'maybe', ...NOT_RUN];

/** "the AMD LLM Gateway" keeps its article in English only. */
const providerName = (provider: string, code: string) => (code === 'en' ? provider : provider.replace(/^the /, ''));

function notRun(item: UnreadImagesItem, say: Say, code: string): string {
    const why = item.kind === 'not_run_files' ? say('unreadImages.notRunFiles')
        : item.provider ? say('unreadImages.notRunProvider', { provider: providerName(item.provider, code) })
        : say('unreadImages.notRunUnplaced');
    const said = [why, say('unreadImages.fixUpdate', { path: updatesPath() })];
    const local = item.fixes?.includes('local_model'), pick = item.fixes?.includes('pick_model');
    if (local || pick) said.push(say(local && pick ? 'unreadImages.fixLocalOrPick' : local ? 'unreadImages.fixLocal' : 'unreadImages.fixPick', { path: readingImagesPath() }));
    return said.join(' ');
}

function sentence(item: UnreadImagesItem, say: Say, code: string): string {
    const names = item.files.join(', ') + (item.more ? ', …' : '');
    const path = readingImagesPath();
    switch (item.kind) {
        case 'maybe':
            return say('unreadImages.maybe', { path });
        case 'file_rule':
            return say('unreadImages.fileRule', { names });
        case 'not_run':
        case 'not_run_files':
            return notRun(item, say, code);
        case 'update':
            return say('unreadImages.update', { names, path: updatesPath() });
        default:
            return item.provider
                ? say('unreadImages.toProvider', { names, provider: providerName(item.provider, code), path })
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
    /** The result without the PC's sentences; all of it, in the app's language, for a run that never started. */
    body: string;
    /** Empty for a run that never started. */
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
    if (notice.items.some((item) => NOT_RUN.includes(item.kind))) return { body: localizeUnreadImages(t, text, notice), note: '', setting: false, documents: false };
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
