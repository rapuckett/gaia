// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { SessionChanges } from '@/api/client.types';
import { GaiaApiError, isPartialUndo } from '@/api/errors';
import { pluralCategory } from '@/i18n/plural';
import { describeFailureWith, type Translate } from '@/i18n/useT';
import { breakPath, wholeFolderNames } from '@/ui/text/breakPath';
import { isMessageKey, isolate, ref, type MessageKey, type Say } from '@webui/i18n/registry';
import { ApiError } from '@webui/services/apiErrors';
import { keptCopiesNote } from '@webui/utils/keptCopies';
import { undoRefusalRef } from '@webui/utils/requestErrors.core';
import { undoneText, type UndoOutcome } from '@webui/utils/undoneText';
import type { UntrackedGroup } from '@webui/utils/untrackedWork';

/** "4 files" as a message param, so each language words its own count. */
export const filesRef = (n: number) => ref(n === 1 ? 'chg.files.one' : 'chg.files.other', { n });

/** "+120 −8" as one left-to-right island, so the signs stay with their numbers in right-to-left text. */
export function countsText(additions: number, deletions: number): string {
    return isolate(`+${additions} \u2212${deletions}`, 'ltr');
}

/** A failed load as our sentence plus the PC's own reason, which stays out of the sentence and goes on its own line. */
export function loadFailure(error: unknown, t: Translate, keys: { withReason: 'turnChanges.loadError' | 'mobileApp.changes.loadFailed'; noReason: 'turnChanges.loadErrorNoReason' | 'mobileApp.changes.loadFailedNoReason' }): { text: string; detail?: string } {
    if (error instanceof GaiaApiError && error.detail) return { text: t(keys.noReason), detail: error.detail };
    return { text: t.compose((say) => say(keys.withReason, { error: describeFailureWith(error, say) })) };
}

/** `base.<CLDR plural form>` in one language half, so Arabic agrees with 2, 3-10 and 11+. */
export function countedKey(base: string, n: number, code: string): MessageKey {
    const key = `${base}.${pluralCategory(code, n)}`;
    if (!isMessageKey(key)) throw new Error(`No "${key}" message for ${n} in ${code}; add every plural form to locales/${code}.ts.`);
    return key;
}

/** An undo the PC refused with nothing changed, worded by its status; null for any other failure. */
export function undoRefusalText(err: unknown, t: Translate): string | null {
    if (!(err instanceof GaiaApiError)) return null;
    const status = err.body?.status;
    const refusal = undoRefusalRef(new ApiError(err.message, err.status, err.detail, typeof status === 'string' ? status : null));
    if (!refusal) return null;
    // The longer sentence points at a button by name; this one stands on its own.
    return t(refusal.ref === 'changes.undoUnsafeRecord' ? 'changes.undoUnsafeRecordShort' : refusal.ref);
}

// An older PC sends only restore_turn's and restore_session's sentence (agents/base/file_snapshots.py), without the status.
const UNKNOWN_ORIGINAL = /^(?:A selected file is not in this turn|No separate original for (?:this|a selected) file)\./;

/** The PC couldn't match a file ticked for its original, so it changed nothing. */
export function isUnknownOriginal(err: unknown): boolean {
    if (!(err instanceof GaiaApiError) || err.status !== 409) return false;
    const status = err.body?.status;
    return status ? status === 'undo_unknown_original' : UNKNOWN_ORIGINAL.test(err.detail);
}

/** A conflict's sentence followed by where to finish the undo, with one gloss. */
export function conflictText(t: Translate, key: 'mobileApp.changes.undoTurnConflict' | 'mobileApp.changes.undoConflict'): string {
    return t.compose((say) => `${say(key)} ${say('changes.undoForceOnPc')}`);
}

/** What an undo did and where it saved the versions it didn't put back, as the desktop says it; the folder can wrap. */
export function undoResultText(result: UndoOutcome & { kept_copies?: string[] }, t: Translate): string {
    return undoneText(result, t) + breakPath(wholeFolderNames(t.compose((say) => keptCopiesNote(result.kept_copies, say))));
}

/** The paths a conflict names; undefined when it carries no list of them. */
export function conflictFiles(err: GaiaApiError): string[] | undefined {
    const list = err.body?.conflicts;
    if (!Array.isArray(list)) return undefined;
    const paths = list.flatMap((entry: unknown) => {
        const path = (entry as { path?: unknown } | null)?.path;
        return typeof path === 'string' && path ? [path] : [];
    });
    return paths.length ? paths : undefined;
}

export interface PartialUndo {
    putBack: number;
    total: number;
    notChanged: string[];
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** What a part-way undo says it did; null for any other failure, or an answer without the counts and the files. */
export function partialUndo(err: unknown): PartialUndo | null {
    if (!isPartialUndo(err)) return null;
    const { put_back: putBack, total, not_changed: list } = err.body!;
    if (!isCount(putBack) || !isCount(total) || total < 1 || !Array.isArray(list)) return null;
    const notChanged = list.filter((path): path is string => typeof path === 'string' && path !== '');
    return notChanged.length ? { putBack, total, notChanged } : null;
}

/** "4 files" in one language half, agreeing with the count. */
function filesPart(say: Say, code: string, n: number): string {
    return say(countedKey('mobileApp.changes.chat.files', n, code), { n });
}

/** The chat's counts as one sentence with one gloss; `key` picks the wording around the files and counts. */
function chatLine(changes: SessionChanges, t: Translate, key: 'mobileApp.changes.chat.total' | 'mobileApp.changes.chat.summary'): string {
    const { files, additions, deletions } = changes.totals;
    return t.compose((say, code) => say(key, { files: filesPart(say, code, files), counts: countsText(additions, deletions) }));
}

/** "4 files changed, +120 −8". */
export const totalText = (changes: SessionChanges, t: Translate) => chatLine(changes, t, 'mobileApp.changes.chat.total');

/** "4 files · +120 −8". */
export const summaryText = (changes: SessionChanges, t: Translate) => chatLine(changes, t, 'mobileApp.changes.chat.summary');

/** The Review changes sheet's heading line, composed with the totals so the gloss appears once. */
export function reviewHeadingText(changes: SessionChanges, t: Translate): string {
    const { files, additions, deletions } = changes.totals;
    return t.compose((say, code) =>
        say('mobileApp.changes.chat.reviewHeading', {
            total: say('mobileApp.changes.chat.total', { files: filesPart(say, code, files), counts: countsText(additions, deletions) }),
        }),
    );
}

/** The incomplete-undo warning: our sentence and group titles as the message, the PC's descriptions as the LTR detail. */
export function untrackedNotice(warning: string, groups: UntrackedGroup[]): { message: string; detail?: string } {
    const lines = groups
        .map((g) => g.entries.filter((e) => e.label).map((e) => (e.count > 1 && g.entries.length > 1 ? `${e.label} \u00d7${e.count}` : e.label)).join('; '))
        .filter(Boolean);
    return {
        message: [warning, ...groups.map((g) => g.title)].join('\n'),
        detail: lines.length ? lines.join('\n') : undefined,
    };
}
