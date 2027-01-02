// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ref, type MessageKey, type Param } from '../i18n/registry';
import { tEn } from '../i18n/translator';
import type { Translate } from '../i18n/translator';

/** GAIA's notes that always read the same. The English text is the one the PC sends, so a note is known by it. */
const FIXED_NOTES: readonly MessageKey[] = [
    'prompt.codeRisk',
    'prompt.note.changes',
    'prompt.note.anyCode',
    'prompt.note.uninspectable',
    'prompt.note.push',
    'prompt.note.credential',
    'prompt.note.screens',
    'prompt.note.clipboardRead',
    'prompt.note.clipboardWrite',
    'prompt.note.windows',
    'prompt.note.ownBrowser',
    'prompt.note.docsTool',
    'prompt.note.unreadElement',
    'prompt.note.hiddenSaved',
    'prompt.note.outsideNew',
    'prompt.note.outsideExisting',
];

/** Earlier wordings, which a PC on an older version still sends. */
// english: matched against the note an older PC sends, never shown
const EARLIER_NOTES: ReadonlyArray<readonly [string, MessageKey]> = [['Can run any code, with your permissions.', 'prompt.note.anyCode']];

/** The same notes where the card offers no Allow to name. */
const DENY_ONLY: Partial<Record<MessageKey, MessageKey>> = {
    'prompt.note.outsideNew': 'prompt.note.outsideNew.denyOnly',
    'prompt.note.outsideExisting': 'prompt.note.outsideExisting.denyOnly',
};

let fixedNotes: Map<string, MessageKey> | null = null;

function fixedNote(note: string, denyOnly: boolean): MessageKey | undefined {
    fixedNotes ??= new Map([...FIXED_NOTES.map((key) => [tEn(key), key] as const), ...EARLIER_NOTES]);
    const key = fixedNotes.get(note);
    return (denyOnly && key && DENY_ONLY[key]) || key;
}

/** Fast and light's note on a shell command it can't check (cpp `shellApprovalNote`). */
const UNCHECKED = /^GAIA can't check where this command reads or writes: (.+)\. It can reach files outside the folders this chat may use(, and GAIA can't tell whether it goes online)?\.$/s;

/** Its note on a web read that hands another address to a site (cpp `forwardingNote`). */
const FORWARDED = /^This sends (\S+) to (\S+), another site\.$/;

/** Its notes that say only that the call can run any code. */
const ANY_CODE: readonly MessageKey[] = ['prompt.codeRisk', 'prompt.note.anyCode', 'prompt.note.uninspectable'];

export function saysAnyCode(note: string): boolean {
    const key = fixedNote(note.trim(), false);
    return !!key && ANY_CODE.includes(key);
}

/** Whether a note says only where a command may reach: information beside a card's warnings. */
export function isReachNote(note: string): boolean {
    return UNCHECKED.test(note.trim());
}

/** That note on a card that shows the whole script: where the command may reach, without the reason. Empty for any other note. */
export function shownReachText(note: string, t: Translate): string {
    const match = UNCHECKED.exec(note.trim());
    return match ? t(match[2] ? 'prompt.unchecked.shownOffline' : 'prompt.unchecked.shown') : '';
}

export function isForwardedNote(note: string): boolean {
    return FORWARDED.test(note.trim());
}

/** A name or path in a note: one sentence, unless a folder's own name holds ". ". */
const NAMED = String.raw`(?:(?!\. ).|\. (?=[^/\\]*[/\\]))+`;

/**
 * What GAIA adds, alone or after another note: where a command reaches (`outside_note`, `private_fetch_note`,
 * `_system_install_block` in shell_tools.py), and that a call sends private text (`EgressHit.note`, Python and C++).
 */
const ADDED = new RegExp(String.raw`(?:Reads or changes files outside this project: ${NAMED}|Reaches \S+ on (?:(?!\. ).)+|Changes (?:(?!\. ).)+, which other programs on this computer share|This sends text that this request read from ${NAMED} \([^()]+\)\. Allow it only if you meant to share that)\.$`);

/** Whether a line is, as a whole, a note GAIA writes. */
export function isGaiaNote(line: string): boolean {
    if (fixedNote(line, false) || UNCHECKED.test(line) || FORWARDED.test(line)) return true;
    const added = ADDED.exec(line);
    return !!added && (added.index === 0 || (line[added.index - 1] === ' ' && isGaiaNote(line.slice(0, added.index - 1))));
}

/** Its most common reasons; a program name is the only part that varies. */
const REASONS: Array<[RegExp, MessageKey]> = [
    [/^(\S+) runs code, which can read and write anywhere you can$/, 'prompt.unchecked.why.runsCode'],
    [/^(\S+) runs a script file, which GAIA does not read$/, 'prompt.unchecked.why.runsScript'],
    [/^GAIA has no rule for what (\S+) reads or writes$/, 'prompt.unchecked.why.noRule'],
    [/^(\S+) starts other programs, which GAIA can't follow$/, 'prompt.unchecked.why.startsPrograms'],
    [/^it runs the program file (\S+), which GAIA can't inspect$/, 'prompt.unchecked.why.programFile'],
    [/^it runs the commands in a file, which GAIA does not read$/, 'prompt.unchecked.why.commandsFile'],
    [/^a file name in it is worked out while the command runs$/, 'prompt.unchecked.why.workedOut'],
    [/^cmd\.exe runs it, and GAIA reads only bash commands$/, 'prompt.unchecked.why.cmdExe'],
];

function reason(text: string): Param | null {
    for (const [pattern, key] of REASONS) {
        const match = pattern.exec(text);
        if (match) return ref(key, match[1] ? { name: match[1] } : undefined);
    }
    return null;
}

/**
 * An approval card's risk note in the UI's language: GAIA's fixed notes, matched
 * whole, and Fast and light's note on an unchecked command, with a reason the UI
 * doesn't know left out outside English. Any other note is shown as the agent wrote it. `mark` wraps the addresses of a
 * forwarding note, which the card then shows as marked text (`isForwardedNote`).
 * `denyOnly` words a note for a card without Allow.
 */
export function riskNoteText(note: string, t: Translate, mark: (s: string) => string = (s) => s, denyOnly = false): string {
    const forwarded = FORWARDED.exec(note.trim());
    if (forwarded) return t('prompt.forwarded', { address: mark(forwarded[1]), site: mark(forwarded[2]) });
    const fixed = fixedNote(note.trim(), denyOnly);
    if (fixed) return t(fixed);
    const match = UNCHECKED.exec(note.trim());
    if (!match) return note;
    const online = !!match[2];
    const why = reason(match[1]);
    if (why) return t(online ? 'prompt.unchecked.offline' : 'prompt.unchecked', { why });
    if (t.locale === 'en') return note;
    return t(online ? 'prompt.unchecked.plainOffline' : 'prompt.unchecked.plain');
}

/** The note on a command that arrives as text. One whose reason the UI doesn't know stays as written, in any language. */
export function relayedNoteText(note: string, t: Translate): string {
    const match = UNCHECKED.exec(note.trim());
    return match && !reason(match[1]) ? note : riskNoteText(note, t);
}

/** A tool's summary, with the fixed note GAIA ends it with taken off and put in the UI's language. */
export function splitSummaryNote(summary: string, t: Translate, denyOnly = false): { text: string; note: string } {
    const at = summary.lastIndexOf('\n');
    const fixed = at > 0 ? fixedNote(summary.slice(at + 1), denyOnly) : undefined;
    return fixed ? { text: summary.slice(0, at), note: t(fixed) } : { text: summary, note: '' };
}
