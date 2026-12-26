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
const item = (over: Partial<UnreadImagesItem> = {}): UnreadImagesItem => ({ kind: 'not_picked', files: ['chart.png', 'scan.v2.pdf'], more: false, provider: 'Fireworks AI', ...over });
const notice = (text: string, ...items: UnreadImagesItem[]): UnreadImages => ({ text, items });

const NAMED = "Images GAIA didn't read: chart.png, scan.v2.pdf.";
const PROVIDER_TEXT = `${NAMED} When GAIA works on its own, it sends images to Fireworks AI only if you choose a model from Fireworks AI in ${SETTING}.`;
const TO_PROVIDER = notice(PROVIDER_TEXT, item());
const TO_AMD = notice(PROVIDER_TEXT.replace(/Fireworks AI/g, 'the AMD LLM Gateway'), item({ provider: 'the AMD LLM Gateway' }));
const UNPLACED = notice(`${NAMED} When GAIA works on its own, it sends images to a model it can't place only if you choose that model in ${SETTING}.`, item({ provider: null }));
const FILE_RULE = notice(`${NAMED} They were added for a different model. To have the model you use now read them, open Documents and read them again.`, item({ kind: 'file_rule', provider: null }));
const UPDATE = notice(`${NAMED} The GAIA agent on your PC is too old to read them when GAIA works on its own. Update GAIA on your PC in ${UPDATES}.`, item({ kind: 'update', provider: null }));
const MAYBE = notice(`Some images in documents may not have been read. When GAIA works on its own, it sends images only to a model on your PC or to the one you chose in ${SETTING}.`, item({ kind: 'maybe', files: [], provider: null }));
const ALL = [TO_PROVIDER, TO_AMD, UNPLACED, FILE_RULE, UPDATE, MAYBE];
const TOO_OLD = "This job didn't run. The GAIA agent on your PC is too old to leave images unread, and ";
const notRun = (text: string, fixes: string[], over: Partial<UnreadImagesItem> = {}) => notice(TOO_OLD + text, item({ kind: 'not_run', files: [], fixes: ['update', ...fixes], ...over }));
const NOT_RUN = [
    notRun(`a model from Fireworks AI would read them. Update GAIA on your PC in ${UPDATES}. You can also choose an image model that runs on your PC, or the one that reads images now, in ${SETTING}.`, ['local_model', 'pick_model']),
    notRun(`a model GAIA can't confirm is on your PC would read them. Update GAIA on your PC in ${UPDATES}. You can also choose the model that reads images now in ${SETTING}.`, ['pick_model'], { provider: null }),
    notRun(`some files in your library were added for a different model. Update GAIA on your PC in ${UPDATES}. You can also choose an image model that runs on your PC in ${SETTING}.`, ['local_model'], { kind: 'not_run_files' }),
    notRun(`some files in your library were added for a different model. Update GAIA on your PC in ${UPDATES}.`, [], { kind: 'not_run_files' }),
];
const LOCALES = ['de', 'es-419', 'pt-BR', 'ar'];

const said = (code: string, of: UnreadImages) => stripIsolates(localizeUnreadImages(translator(code), of.text, of));
/** The app's own language, without the English that Arabic adds in brackets. */
const own = (text: string) => stripIsolates(text).replace(/ \(.*\)$/s, '');

describe('images a run left out', () => {
    it("is worded as the backend's own sentences in English", () => {
        const python = readFileSync(resolve(__dirname, '../../../../../ui/unread_images.py'), 'utf8').replace(/"\s+f?"/g, '').replace(/\{who\}/g, '{provider}');
        const told = (key: keyof typeof en.messages) => en.messages[key].replace('{path}', key === 'unreadImages.update' ? UPDATES : SETTING).replace("Images GAIA didn't read: {names}. ", '');
        for (const key of ['unreadImages.toProvider', 'unreadImages.unplaced', 'unreadImages.fileRule', 'unreadImages.update', 'unreadImages.maybe'] as const) expect(python).toContain(told(key));
        for (const key of ['unreadImages.notRunProvider', 'unreadImages.notRunUnplaced', 'unreadImages.notRunFiles', 'unreadImages.fixLocal', 'unreadImages.fixPick', 'unreadImages.fixLocalOrPick'] as const) expect(python).toContain(told(key).replace(TOO_OLD, ''));
        for (const of of [...ALL, ...NOT_RUN]) expect(said('en', of)).toBe(of.text);
    });

    it.each(LOCALES)('is said in %s, naming the images, the provider and the way to the setting', (code) => {
        const t = translator(code);
        const path = (group: MessageKey, page: MessageKey) => (['settings.title', group, page] as const).map((key) => t.bare(key).replace(/\u00AD/g, '')).join(' › ');
        for (const of of ALL) expect(own(said(code, of))).not.toMatch(/GAIA didn't|Reading images|works on its own/);
        for (const of of [TO_PROVIDER, UNPLACED, FILE_RULE, UPDATE]) expect(said(code, of)).toContain('chart.png, scan.v2.pdf');
        for (const of of [TO_PROVIDER, UNPLACED, MAYBE]) expect(said(code, of)).toContain(path('settings.group.models', 'setup.job.vision'));
        expect(said(code, UPDATE)).toContain(path('settings.section.general', 'update.settings.title'));
        expect(own(said(code, TO_PROVIDER)).match(/Fireworks AI/g)).toHaveLength(2);
        expect(own(said(code, TO_AMD))).not.toContain('the AMD');
    });

    it.each(LOCALES)('says in %s why a run never started, as its error', (code) => {
        const t = translator(code);
        for (const of of NOT_RUN) {
            const split = splitUnreadImages(t, `Error: ${of.text}`, of)!;
            expect(split).toEqual({ body: `Error: ${localizeUnreadImages(t, of.text, of)}`, note: '', setting: false, documents: false });
            expect(own(split.body)).not.toMatch(/didn't run|would read|too old|You can/);
        }
    });

    it('says there were more images than it names', () => {
        expect(said('de', notice('', item({ more: true })))).toContain('chart.png, scan.v2.pdf, ….');
    });

    it("keeps the PC's words for a reason this app doesn't know", () => {
        const later = notice('Images are resting.', { ...item(), kind: 'resting' });
        expect(splitUnreadImages(translator('de'), 'All done.\n\nImages are resting.', later)).toEqual({ body: 'All done.', note: 'Images are resting.', setting: false, documents: false });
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
        expect(splitUnreadImages(de, `All done.\n\n${UNPLACED.text}`, UNPLACED)).toEqual({ body: 'All done.', note: localizeUnreadImages(de, UNPLACED.text, UNPLACED), setting: true, documents: false });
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
