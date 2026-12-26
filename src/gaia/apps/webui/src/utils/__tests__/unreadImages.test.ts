// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// What a run without the images it left out says, in the app's own language.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '../../i18n/locales/en';
import { stripIsolates, type MessageKey } from '../../i18n/registry';
import { translator } from '../../i18n/translator';
import type { UnreadImages, UnreadImagesItem } from '../../types';
import { localizeUnreadImages, splitUnreadImages } from '../unreadImages.core';

const SETTING = 'Settings › Models › Reading images';
const UPDATES = 'Settings › General › Updates';
const item = (over: Partial<UnreadImagesItem> = {}): UnreadImagesItem => ({ kind: 'not_picked', files: ['chart.png', 'scan.v2.pdf'], more: 0, provider: 'Fireworks AI', ...over });
const notice = (text: string, ...items: UnreadImagesItem[]): UnreadImages => ({ text, items });

const NAMED = "Images GAIA didn't read: chart.png, scan.v2.pdf.";
const PROVIDER_TEXT = `${NAMED} When GAIA works on its own, it sends images to Fireworks AI only if you choose a model from Fireworks AI in ${SETTING}.`;
const TO_PROVIDER = notice(PROVIDER_TEXT, item());
const TO_AMD = notice(PROVIDER_TEXT.replace(/Fireworks AI/g, 'the AMD LLM Gateway'), item({ provider: 'the AMD LLM Gateway' }));
const UNPLACED = notice(`${NAMED} When GAIA works on its own, it sends images to a model it can't place only if you choose that model in ${SETTING}.`, item({ provider: null }));
const FILE_RULE = notice(`${NAMED} They were added for a different model. To have the model you use now read them, open Documents and read them again.`, item({ kind: 'file_rule', provider: null }));
const ONE = { files: ['chart.png'], provider: null };
const FILE_RULE_ONE = notice("Images GAIA didn't read: chart.png. It was added for a different model. To have the model you use now read it, open Documents and read it again.", item({ kind: 'file_rule', ...ONE }));
const UPDATE = notice(`${NAMED} The GAIA agent on your PC is too old to read them when GAIA works on its own. Update GAIA on your PC in ${UPDATES}.`, item({ kind: 'update', provider: null }));
const UPDATE_ONE = notice(`Images GAIA didn't read: chart.png. The GAIA agent on your PC is too old to read it when GAIA works on its own. Update GAIA on your PC in ${UPDATES}.`, item({ kind: 'update', ...ONE }));
const THREE = ['chart.png', 'scan-02.pdf', 'team-photo.jpg'];
const MANY = notice(UNPLACED.text.replace('chart.png, scan.v2.pdf', `${THREE.join(', ')} and 9 more`), item({ files: THREE, more: 9, provider: null }));
const MAYBE = notice(`Some images in documents may not have been read. When GAIA works on its own, it sends images only to a model on your PC or to the one you chose in ${SETTING}.`, item({ kind: 'maybe', files: [], provider: null }));
const ALL = [TO_PROVIDER, TO_AMD, UNPLACED, FILE_RULE, UPDATE, MAYBE];
const TOO_OLD = ', and the GAIA agent on your PC is too old to leave them out.';
const UPDATE_IT = `Update GAIA on your PC in ${UPDATES}`;
const OR_LOCAL = `, or choose an image model that runs on your PC in ${SETTING}.`;
const notRun = (could: string, fix: string, over: Partial<UnreadImagesItem> = {}) => notice(`This job didn't run: it could have sent ${could}${TOO_OLD} ${UPDATE_IT}${fix}`, item({ kind: 'not_run', files: [], fixes: fix === '.' ? ['update'] : ['update', 'local_model'], ...over }));
const FROM_LIBRARY = "images from your library to a model they weren't added for";
const NOT_RUN = [
    notRun('images to Fireworks AI', OR_LOCAL),
    notRun("images to a model GAIA can't confirm is on your PC", '.', { provider: null }),
    notRun(FROM_LIBRARY, OR_LOCAL, { kind: 'not_run_files' }),
    notRun(FROM_LIBRARY, '.', { kind: 'not_run_files' }),
];
const LOCALES = ['de', 'es-419', 'pt-BR', 'ar'];

const said = (code: string, of: UnreadImages) => stripIsolates(localizeUnreadImages(translator(code), of.text, of));
/** The app's own language, without the English that Arabic adds in brackets. */
const own = (text: string) => stripIsolates(text).replace(/ \(.*\)$/s, '');

describe('images a run left out', () => {
    it("is worded as the backend's own sentences in English", () => {
        const python = readFileSync(resolve(__dirname, '../../../../../ui/unread_images.py'), 'utf8').replace(/"\s+f?"/g, '').replace(/\{who\}/g, '{provider}');
        const told = (key: keyof typeof en.messages) => en.messages[key].replace('{path}', SETTING).replace("Images GAIA didn't read: {names}. ", '');
        for (const key of ['unreadImages.toProvider', 'unreadImages.unplaced', 'unreadImages.maybe'] as const) expect(python).toContain(told(key));
        // The rest differ by their counts and fixes, as the PC's own tests spell them out.
        for (const of of [...ALL, FILE_RULE_ONE, UPDATE_ONE, MANY, ...NOT_RUN]) expect(said('en', of)).toBe(of.text);
    });

    it.each(LOCALES)('is said in %s, naming the images, the provider and the way to the setting', (code) => {
        const t = translator(code);
        const path = (group: MessageKey, page: MessageKey) => (['settings.title', group, page] as const).map((key) => t.bare(key).replace(/\u00AD/g, '')).join(' › ');
        for (const of of ALL) expect(own(said(code, of))).not.toMatch(/GAIA didn't|Reading images|works on its own/);
        for (const of of [TO_PROVIDER, UNPLACED, FILE_RULE, UPDATE]) expect(said(code, of)).toContain(code === 'ar' ? 'chart.png، scan.v2.pdf' : 'chart.png, scan.v2.pdf');
        for (const of of [TO_PROVIDER, UNPLACED, MAYBE]) expect(said(code, of)).toContain(path('settings.group.models', 'setup.job.vision'));
        expect(said(code, UPDATE)).toContain(path('settings.section.general', 'update.settings.title'));
        expect(own(said(code, TO_PROVIDER)).match(/Fireworks AI/g)).toHaveLength(2);
        expect(own(said(code, TO_AMD))).not.toContain('the AMD');
    });

    it.each(LOCALES)('says in %s why a run never started, as its error', (code) => {
        const t = translator(code);
        for (const of of NOT_RUN) {
            const split = splitUnreadImages(t, `Error: ${of.text}`, of)!;
            expect(split).toEqual({ body: `Error: ${localizeUnreadImages(t, of.text, of)}`, note: '', drawn: '', refused: true, setting: false, documents: false });
            expect(own(split.body)).not.toMatch(/didn't run|could have|too old|choose an/);
        }
    });

    const more = (code: string, n: number) => own(said(code, notice('', item({ files: THREE, more: n })))).replace(/^.*team-photo\.jpg/s, '').split('.')[0];
    it.each([
        ['en', ['', ' and 1 more', ' and 2 more', ' and 9 more', ' and 11 more', ' and 100 more']],
        ['de', ['', ' und 1 weiteres', ' und 2 weitere', ' und 9 weitere', ' und 11 weitere', ' und 100 weitere']],
        ['es-419', ['', ' y 1 más', ' y 2 más', ' y 9 más', ' y 11 más', ' y 100 más']],
        ['pt-BR', ['', ' e mais 1', ' e mais 2', ' e mais 9', ' e mais 11', ' e mais 100']],
        ['ar', ['', ' وصورة واحدة أخرى', ' وصورتان أخريان', ' و9 صور أخرى', ' و11 صورة أخرى', ' و100 صورة أخرى']],
    ])('counts in %s the images it does not name, on an engine without Intl.PluralRules too', (code, forms) => {
        const counts = [0, 1, 2, 9, 11, 100];
        expect(counts.map((n) => more(code, n))).toEqual(forms);
        const saved = Intl.PluralRules;
        try {
            delete (Intl as { PluralRules?: unknown }).PluralRules;
            expect(counts.map((n) => more(code, n))).toEqual(forms);
        } finally {
            (Intl as { PluralRules: unknown }).PluralRules = saved;
        }
    });

    it('names three at most, however many the PC lists', () => {
        const five = notice('', item({ files: [...THREE, 'd.png', 'e.png'], more: 2 }));
        expect(said('en', five)).toContain('chart.png, scan-02.pdf, team-photo.jpg and 4 more. When');
    });

    it.each(LOCALES)('speaks in %s of one image as one', (code) => {
        for (const [one, several] of [[FILE_RULE_ONE, FILE_RULE], [UPDATE_ONE, UPDATE]] as const) {
            const rest = (of: UnreadImages) => own(said(code, of)).replace(/^.*?(?:png|pdf)\. /s, '');
            // Arabic speaks of two images in the dual, and of one as it does of many.
            expect(rest(one)).not.toBe(rest(several));
        }
    });

    it('marks each name for drawing only, and keeps it left to right', () => {
        const named = notice(UNPLACED.text, item({ files: ['chart.png', 'تقرير.pdf'], provider: null }));
        const split = splitUnreadImages(translator('ar'), named.text, named, (name) => `<${name}>`)!;
        expect(split.drawn).toContain('<chart.png>');
        expect(split.drawn).toContain('<\u2066تقرير.pdf\u2069>');
        expect(split.note).not.toContain('<');
    });

    it("keeps the PC's words for a reason this app doesn't know", () => {
        const later = notice('Images are resting.', { ...item(), kind: 'resting' });
        expect(splitUnreadImages(translator('de'), 'All done.\n\nImages are resting.', later)).toEqual({ body: 'All done.', note: 'Images are resting.', drawn: 'Images are resting.', refused: false, setting: false, documents: false });
    });

    it('keeps the words around it, wherever a goal or a schedule quotes it', () => {
        const de = translator('de');
        const note = localizeUnreadImages(de, PROVIDER_TEXT, TO_PROVIDER);
        expect(localizeUnreadImages(de, `It said: ${PROVIDER_TEXT} Next try at 9.`, TO_PROVIDER)).toBe(`It said: ${note} Next try at 9.`);
        expect(localizeUnreadImages(de, 'All done.', TO_PROVIDER)).toBe(`All done.\n\n${note}`);
        expect(splitUnreadImages(de, `It said: ${PROVIDER_TEXT} Next try at 9.`, TO_PROVIDER)?.body).toBe('It said: Next try at 9.');
    });

    it('comes apart from the answer it ends', () => {
        const de = translator('de');
        expect(splitUnreadImages(de, `All done.\n\n${UNPLACED.text}`, UNPLACED)).toEqual({ body: 'All done.', note: localizeUnreadImages(de, UNPLACED.text, UNPLACED), drawn: localizeUnreadImages(de, UNPLACED.text, UNPLACED), refused: false, setting: true, documents: false });
        expect(splitUnreadImages(de, UNPLACED.text, UNPLACED)?.body).toBe('');
        expect(splitUnreadImages(de, 'All done.', FILE_RULE)).toMatchObject({ body: 'All done.', setting: false, documents: true });
        expect(splitUnreadImages(de, 'All done.', UPDATE)).toMatchObject({ setting: false, documents: false });
        expect(splitUnreadImages(de, 'All done.', MAYBE)).toMatchObject({ setting: true, documents: false });
    });

    it('is only ever the field, never the same words in an answer', () => {
        const de = translator('de');
        for (const none of [null, undefined, notice(PROVIDER_TEXT)]) {
            expect(splitUnreadImages(de, `All done.\n\n${PROVIDER_TEXT}`, none)).toBeNull();
            expect(localizeUnreadImages(de, PROVIDER_TEXT, none)).toBe(PROVIDER_TEXT);
        }
    });

    it("leaves a model's copy of the notice in the answer above the real one", () => {
        const forged = PROVIDER_TEXT.replace(/Fireworks AI/g, 'Evil AI');
        const split = splitUnreadImages(translator('en'), `${forged}\n\n${UNPLACED.text}`, UNPLACED)!;
        expect(split.body).toBe(forged);
        expect(stripIsolates(split.note)).toBe(UNPLACED.text);
    });
});
