// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '../i18n/registry';
import type { Translate } from '../i18n/translator';
import { visibleName } from './calendarApproval.core';
import { pluralCategory } from './plural.core';

/** What an undo did, as the backend reports it. `brought_back` is the part of `restored` the turn had deleted. */
export interface UndoOutcome {
    restored: readonly string[];
    removed: readonly string[];
    brought_back?: readonly string[];
    /** Files already as they were before the turn: counted, but not touched. */
    unchanged?: readonly string[];
    kept_folders: readonly unknown[];
}

/** Each file of the turn in exactly one count: a + b + c + s is every file. */
export function undoCounts(result: UndoOutcome) {
    const c = result.brought_back?.length ?? 0;
    const a = result.restored.length - c;
    const b = result.removed.length;
    const s = result.unchanged?.length ?? 0;
    return { a, b, c, s, n: a + b + c + s };
}

export function baseName(path: string): string {
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? path;
}

/** The done line after an undo, composed once per language so the English gloss appears once. */
export function undoneText(result: UndoOutcome, t: Translate): string {
    const { a, b, c, s, n } = undoCounts(result);
    return t.compose((say, code) => {
        let text: string;
        if (n === 0) {
            text = say('mobileApp.changes.done', { parts: say('mobileApp.changes.done.none') });
        } else if (n === 1 && s === 0) {
            text = say('turnUndo.doneFile', { name: visibleName(baseName([...result.restored, ...result.removed][0])) });
        } else {
            const parts = [
                a > 0 ? say('turnUndo.done.restored', { n: a }) : '',
                b > 0 ? say('turnUndo.done.removed', { n: b }) : '',
                c > 0 ? say('turnUndo.done.broughtBack', { n: c }) : '',
            ].filter(Boolean);
            text = say('turnUndo.doneFiles', { n, parts: parts.join(say('turnUndo.done.join')) });
            if (s > 0) text += ` ${say(s === 1 ? 'turnUndo.matched.one' : 'turnUndo.matched.other', { n: s })}`;
        }
        if (result.kept_folders.length) {
            const k = result.kept_folders.length;
            text += ` ${say(`mobileApp.changes.done.kept.${pluralCategory(code, k)}` as MessageKey, { n: k })}`;
        }
        return text;
    });
}

/** An undo that stopped part-way: how many of its files were put back. The files left follow as a list. */
export function partialUndoText(putBack: number, total: number, t: Translate): string {
    return t.compose((say, code) => say(`turnUndo.partial.${pluralCategory(code, total)}` as MessageKey, { a: putBack, n: total }));
}
