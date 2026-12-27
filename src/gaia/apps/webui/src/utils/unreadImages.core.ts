// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The images a run GAIA did on its own left out, from the result's own field (`gaia/ui/unread_images.py`), in the app's language. */

import { isolate, ref, type MessageRef, type Say } from '../i18n/registry';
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

/** Names drawn at most; the others are counted. */
const NAMED = 3;
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

/** How a place draws each file name in the sentence, e.g. in an element of its own. */
export type DrawName = (name: string) => string;
const plain: DrawName = (name) => name;

/** The names, then "and 9 more". */
function namesOf(item: UnreadImagesItem, draw: DrawName): MessageRef {
    // An extension stays at a name's right end in every language.
    const [image1 = '', image2 = '', image3 = ''] = item.files.map((name) => draw(RTL_LETTER.test(name) ? isolate(name, 'ltr') : name));
    const names = item.files.length < 2 ? ref('unreadImages.names1', { image1 })
        : item.files.length === 2 ? ref('unreadImages.names2', { image1, image2 })
        : ref('unreadImages.names3', { image1, image2, image3 });
    const more = item.more + Math.max(0, item.files.length - NAMED);
    return more ? ref('unreadImages.namesMore.other', { names, n: more }) : names;
}

function notRun(item: UnreadImagesItem, say: Say, code: string): string {
    const why = item.kind === 'not_run_files' ? say('unreadImages.notRunFiles')
        : item.provider ? say('unreadImages.notRunProvider', { provider: providerName(item.provider, code) })
        : say('unreadImages.notRunUnplaced');
    const fix = item.fixes?.includes('local_model')
        ? say('unreadImages.fixUpdateOrLocal', { updates: updatesPath(), path: readingImagesPath() })
        : say('unreadImages.fixUpdate', { path: updatesPath() });
    return `${why} ${fix}`;
}

function sentence(item: UnreadImagesItem, say: Say, code: string, draw: DrawName): string {
    const names = namesOf(item, draw);
    const n = item.files.length + item.more;
    const path = readingImagesPath();
    switch (item.kind) {
        case 'maybe':
            return say('unreadImages.maybe', { path });
        case 'file_rule':
            return say('unreadImages.fileRule.other', { n, names });
        case 'not_run':
        case 'not_run_files':
            return notRun(item, say, code);
        case 'update':
            return say('unreadImages.update.other', { n, names, path: updatesPath() });
        default:
            return item.provider
                ? say('unreadImages.toProvider', { names, provider: providerName(item.provider, code), path })
                : say('unreadImages.unplaced', { names, path });
    }
}

function noteOf(t: Translate, notice: UnreadImages, draw: DrawName = plain): string {
    // A newer PC's reason this app has no words for: the PC's own.
    if (notice.items.some((item) => !KINDS.includes(item.kind))) return notice.text;
    const note = t.compose((say, code) => notice.items.map((item) => sentence(item, say, code, draw)).join(' '));
    // A label's soft hyphens have no place in a sentence that is also copied and read aloud.
    return note.replace(/\u00AD/g, '');
}

export interface SplitUnreadImages {
    /** The result without the PC's sentences; all of it, in the app's language, for a run that never started. */
    body: string;
    /** Empty for a run that never started. */
    note: string;
    /** `note` with each file name as `draw` made it; `note` is for copying and reading aloud. */
    drawn: string;
    /** The run never started: a refusal with a way forward, not a failure. */
    refused: boolean;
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

/** Whether the run never started. */
export const isRefused = (notice: UnreadImages | null | undefined): boolean => !!notice?.items.some((item) => NOT_RUN.includes(item.kind));

/** A result and its notice apart. Null without the field, whatever the text says: only the PC's own report is a notice. */
export function splitUnreadImages(t: Translate, text: string, notice: UnreadImages | null | undefined, draw?: DrawName): SplitUnreadImages | null {
    if (!notice?.items.length) return null;
    if (isRefused(notice)) return { body: localizeUnreadImages(t, text, notice), note: '', drawn: '', refused: true, setting: false, documents: false };
    const [before, after] = around(text, notice.text);
    return {
        body: [before.trimEnd(), after.trim()].filter(Boolean).join(' '),
        note: noteOf(t, notice),
        drawn: noteOf(t, notice, draw),
        refused: false,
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
