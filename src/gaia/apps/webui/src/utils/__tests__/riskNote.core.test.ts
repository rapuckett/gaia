// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { bracketParts, stripIsolates } from '../../i18n/registry';
import { translator } from '../../i18n/useT';
import { isGaiaNote, relayedNoteText, riskNoteText, saysAnyCode, shownReachText, splitSummaryNote } from '../riskNote.core';

const en = translator('en');
const ar = translator('ar');
const NOTE = "GAIA can't check where this command reads or writes: python3 runs code, which can read and write anywhere you can. It can reach files outside the folders this chat may use.";

describe('riskNoteText', () => {
    it('leaves English as Fast and light wrote it', () => {
        expect(stripIsolates(riskNoteText(NOTE, en))).toBe(NOTE);
        const online = NOTE.replace(/\.$/, ", and GAIA can't tell whether it goes online.");
        expect(stripIsolates(riskNoteText(online, en))).toBe(online);
    });

    it('translates the note and its reason into Arabic', () => {
        const said = stripIsolates(riskNoteText(NOTE, ar));
        expect(said).toMatch(/^لا يستطيع GAIA التحقق/);
        expect(said).toContain('python3 يشغّل تعليمات برمجية');
    });

    it('says the note without a reason it does not know, rather than in English', () => {
        const odd = NOTE.replace('python3 runs code, which can read and write anywhere you can', 'git is pointed at another folder');
        expect(stripIsolates(riskNoteText(odd, en))).toBe(odd);
        expect(stripIsolates(riskNoteText(odd, ar))).toMatch(/^لا يستطيع GAIA التحقق[^:]*\./);
    });

    it('keeps a relayed note as written where it does not know the reason', () => {
        const odd = NOTE.replace('python3 runs code, which can read and write anywhere you can', 'git is pointed at another folder');
        for (const t of [en, ar, translator('de')]) expect(relayedNoteText(odd, t)).toBe(odd);
        expect(relayedNoteText(NOTE, ar)).toBe(riskNoteText(NOTE, ar));
    });

    it('says in each language that a web read sends an address to another site', () => {
        const sent = 'This sends https://intranet.example/plan to api.microlink.io, another site.';
        expect(stripIsolates(riskNoteText(sent, en))).toBe(sent);
        for (const locale of ['ar', 'es-419', 'pt-BR'] as const) {
            const said = stripIsolates(riskNoteText(sent, translator(locale)));
            expect(said).not.toBe(sent);
            expect(said).toContain('https://intranet.example/plan');
            expect(said).toContain('api.microlink.io');
        }
    });

    it('says beside a shown script only where the command may reach, in every language', () => {
        const offline = NOTE.replace(/\.$/, ", and GAIA can't tell whether it goes online.");
        expect(shownReachText(NOTE, en)).toBe('This command can reach files outside the folders this chat may use.');
        expect(shownReachText(offline, en)).toBe("This command can reach files outside the folders this chat may use, and GAIA can't tell whether it goes online.");
        for (const locale of ['ar', 'de', 'es-419', 'pt-BR'] as const) {
            const t = translator(locale);
            expect(shownReachText(offline, t)).not.toBe(shownReachText(NOTE, t));
            expect(shownReachText(offline, t)).not.toContain('python3');
        }
        expect(shownReachText('Changes files or repository state where it runs.', en)).toBe('');
    });

    it("shows any other agent's note as written", () => {
        expect(riskNoteText('Publishes the site.', ar)).toBe('Publishes the site.');
    });

    it('puts a fixed note in the UI language only when it is the whole note', () => {
        const fixed = 'Can run any code with your permissions.';
        expect(stripIsolates(riskNoteText(fixed, ar))).toBe(`يمكنه تشغيل أي برنامج بصلاحياتك. (${fixed})`);
        for (const other of [`${fixed} Reads or changes files outside this project: /etc/hosts.`, `Really: ${fixed}`, fixed.toLowerCase()]) {
            expect(riskNoteText(other, ar)).toBe(other);
        }
    });

    it('knows the wording an older PC sends, and shows the one of today', () => {
        const older = 'Can run any code, with your permissions.';
        expect(riskNoteText(older, en)).toBe('Can run any code with your permissions.');
        expect(stripIsolates(riskNoteText(older, ar))).toContain('يمكنه تشغيل أي برنامج بصلاحياتك.');
        expect(saysAnyCode(older)).toBe(true);
        expect(isGaiaNote(older)).toBe(true);
    });

    it("names the card's own button, except where the card has none", () => {
        const notes = ["This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back.", "This file is already there, outside this chat's folders. Allowing it once covers only this change."];
        for (const locale of ['de', 'ar'] as const) {
            const t = translator(locale);
            const button = t.bare('prompt.allowOnce');
            for (const note of notes) {
                expect(stripIsolates(riskNoteText(note, t))).toContain(locale === 'de' ? `„${button}“` : `«${button}»`);
                expect(splitSummaryNote(`Save?\n${note}`, t, true).note).toBe(riskNoteText(note, t, undefined, true));
            }
        }
    });

    it.each([
        ['en', "This is outside this chat's folders.", "This file is already there, outside this chat's folders."],
        ['de', 'Das liegt außerhalb der Ordner dieses Chats.', 'Diese Datei gibt es schon, außerhalb der Ordner dieses Chats.'],
        ['es-419', 'Esto está fuera de las carpetas de este chat.', 'Este archivo ya existe, fuera de las carpetas de este chat.'],
        ['pt-BR', 'Isto está fora das pastas desta conversa.', 'Este arquivo já existe, fora das pastas desta conversa.'],
        ['ar', 'هذا خارج مجلدات هذه المحادثة.', 'هذا الملف موجود بالفعل خارج مجلدات هذه المحادثة.'],
    ] as const)('says only where a file is on a card that can only be denied (%s)', (locale, fresh, there) => {
        const t = translator(locale);
        const said = (note: string) => stripIsolates(bracketParts(riskNoteText(note, t, undefined, true))[0]).trim();
        expect(said("This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back.")).toBe(fresh);
        expect(said("This file is already there, outside this chat's folders. Allowing it once covers only this change.")).toBe(there);
    });

    it('takes a fixed note off the end of a summary, and nothing else', () => {
        const note = 'Captures everything on your screens, on every monitor.';
        expect(splitSummaryNote(`Take a screenshot?\n${note}`, ar)).toEqual({ text: 'Take a screenshot?', note: riskNoteText(note, ar) });
        for (const summary of [note, `Take a screenshot? ${note}`, `${note}\nTake a screenshot?`, `Post this?\nbody:\n    Hello\n    ${note}`, `Post this?\n${note} `]) {
            expect(splitSummaryNote(summary, ar)).toEqual({ text: summary, note: '' });
        }
    });
});
