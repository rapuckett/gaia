// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readFileSync } from 'fs';
import { join } from 'path';

import { stripIsolates } from '@webui/i18n/registry';
import { translator } from '@webui/i18n/translator';
import type { SetupCatalogEntry } from '@webui/types';

import { GaiaApiError } from '@/api/errors';
import type { Translate } from '@/i18n/useT';
import { drawnForms } from '@/ui/text/catalogForms';
import { fitBreaks } from '@/ui/text/fitBreaks';

import { createConfirmBroker } from './ConfirmSheet';
import { logsByStage } from './logLines';
import { lowDiskRequest, noFitAsk, noFitRequest, redownloadRequest, serverConfirmRequest, setupConfirmFrom, type ConfirmRequest } from './setupConfirm';

type Say = (key: string, params?: Record<string, string>) => string;
const say: Say = (key, params) => `${key}${params ? JSON.stringify(params) : ''}`;
const t = Object.assign(say, { compose: (build: (say: Say, code: string) => string) => build(say, 'en') }) as unknown as Translate;
const request: ConfirmRequest = { title: 'T', body: [], confirmLabel: 'Yes', cancelLabel: 'No' };

describe('confirm broker', () => {
    it('hands the confirm to the caller that asked', async () => {
        const seen: unknown[] = [];
        const broker = createConfirmBroker((p) => seen.push(p));
        const answer = broker.ask(request);
        broker.settle(true);
        await expect(answer).resolves.toBe(true);
        expect(seen).toHaveLength(2);
        expect(seen[1]).toBeNull();
    });

    it('answers no on cancel and when a newer question replaces the open one', async () => {
        const broker = createConfirmBroker(() => undefined);
        const first = broker.ask(request);
        const second = broker.ask(request);
        await expect(first).resolves.toBe(false);
        broker.settle(false);
        await expect(second).resolves.toBe(false);
    });
});

describe('setupConfirmFrom', () => {
    const conflict = (body: Record<string, unknown> | null, status = 409) =>
        new GaiaApiError(status, 'x', undefined, undefined, body);

    it('reads a confirmable 409 and ignores every other error', () => {
        const body = { code: 'low_disk', message: 'm', acknowledge: 'acknowledge_low_disk' };
        expect(setupConfirmFrom(conflict(body))).toEqual(body);
        expect(setupConfirmFrom(conflict(body, 500))).toBeNull();
        expect(setupConfirmFrom(conflict({ code: 'busy', message: 'm' }))).toBeNull();
        expect(setupConfirmFrom(conflict(null))).toBeNull();
        expect(setupConfirmFrom(new Error('x'))).toBeNull();
    });
});

describe('confirm title', () => {
    it('wraps in full: the sheet title carries no line cap', () => {
        const host = readFileSync(join(__dirname, '../../../ui/overlays/SheetHost.tsx'), 'utf8');
        const title = host.slice(host.indexOf('accessibilityRole="header"') - 120, host.indexOf('{entry.title}') + 20);
        expect(title).toContain('{entry.title}');
        expect(title).not.toContain('numberOfLines');
    });
});

describe('confirm wording', () => {
    it('low disk carries the three sizes, kept left to right', () => {
        const r = lowDiskRequest({ needGb: 23.3, freeGb: 10, freeUpGb: 13.3 }, t);
        expect(r.title).toBe('setup.confirm.lowDiskTitle');
        expect(r.body[0]).toContain('23.3 GB');
        expect(r.body[0]).toContain('10.0 GB');
        expect(r.body[0]).toContain('13.3 GB');
        expect(r.cancelLabel).toBe('setup.confirm.changeModels');
    });

    it('may-not-fit names the model for one and lists each for many', () => {
        expect(noFitRequest([{ name: 'Big', why: 'w' }], t).title).toContain('"name":"\u2066Big\u2069"');
        const many = noFitRequest([{ name: 'A', why: 'a' }, { name: 'B', why: 'b' }], t);
        expect(many.title).toBe('setup.confirm.noFitMany');
        expect(many.body).toEqual(['A: a', 'B: b']);
    });

    it('asks the tight wording only when every asked model is tight, and the may-not-fit wording for a mix', () => {
        const model = (e: Partial<SetupCatalogEntry>) => ({ id: 'a', name: 'A', fits: true, tight: true, need_gb: 12, capacity_gb: 14, ...e }) as SetupCatalogEntry;
        const tightOnly = noFitAsk([model({})], t, 'en')!;
        expect(tightOnly.title).toContain('setup.confirm.tightOne');
        expect(tightOnly.confirmLabel).toBe('setup.confirm.useAnyway');
        expect(tightOnly.body).toEqual(['setup.confirm.tightBody']);
        const mixed = noFitAsk([model({}), model({ id: 'b', name: 'B', fits: false, tight: false })], t, 'en')!;
        expect(mixed.title).toBe('setup.confirm.noFitMany');
        expect(mixed.confirmLabel).toBe('setup.confirm.downloadAnyway');
        expect(noFitAsk([model({ need_gb: null })], t, 'en')).toBeNull();
        expect(noFitAsk([], t, 'en')).toBeNull();
    });

    it('low disk is one composed sentence with each value isolated, and no cap on the title', () => {
        const body = lowDiskRequest({ needGb: 23.3, freeGb: 10, freeUpGb: 13.3 }, t).body;
        expect(body).toHaveLength(1);
        const params = JSON.parse(body[0]!.slice('setup.summary.short'.length)) as Record<string, string>;
        expect(params.need).toBe('\u206623.3 GB\u2069');
        expect(params.drive).toBe('\u2066setup.summary.theDrive\u2069');
        expect(params.drive).not.toContain('{');
    });

    it('re-download names the model and the size as separate isolated values in one sentence', () => {
        const r = redownloadRequest('Qwen3 4B', 6_000_000_000, t);
        expect(r.title).toBe('setup.redownload.title{"name":"\u2066Qwen3 4B\u2069"}');
        expect(r.body).toHaveLength(1);
        const params = JSON.parse(r.body[0]!.slice('mobileApp.setup.redownload.body'.length)) as Record<string, string>;
        expect(stripIsolates(params.name!)).toBe('Qwen3 4B');
        expect(stripIsolates(params.size!)).toMatch(/^\(.*GB\)$/);
        expect(params.name).not.toContain('GB');
        expect(r.danger).toBe(true);
    });

    it('re-download in Arabic keeps "(6.0 GB)" as one unbreakable left-to-right unit with the parentheses inside', () => {
        const [body] = redownloadRequest('Qwen3 4B', 6_000_000_000, translator('ar')).body;
        expect(body).toContain('\u2068(6.0\u00A0GB)\u2069');
    });

    it('only the low-disk questions make the safe choice stand out', () => {
        expect(lowDiskRequest({ needGb: 23.3, freeGb: 10, freeUpGb: 13.3 }, t).safeCancel).toBe(true);
        expect(serverConfirmRequest({ code: 'low_disk', message: 'msg', acknowledge: 'acknowledge_low_disk' }, t).safeCancel).toBe(true);
        expect(serverConfirmRequest({ code: 'no_fit', message: 'msg', acknowledge: 'acknowledge_no_fit' }, t).safeCancel).toBeFalsy();
        expect(noFitRequest([{ name: 'Big', why: 'w' }], t).safeCancel).toBeFalsy();
        expect(redownloadRequest('Qwen3 4B', 6_000_000_000, t).safeCancel).toBeFalsy();
    });

    const QWEN = 'Qwen3.6-35B-A3B-GGUF';
    const LOW_DISK = { code: 'low_disk', acknowledge: 'acknowledge_low_disk', message: `m, or skip ${QWEN} (saves 23.3 GB).`, free_up_gb: 5.3, reserve_gb: 10, path: 'D:\\models', drop: [QWEN] } as const;
    const figures = (need_gb: number, free_gb: number) => ({ ...LOW_DISK, drop: [QWEN], need_gb, free_gb });

    it.each([
        ['en', 'This download leaves only 4.7 GB free on D:\\models. Free 5.3 GB to keep 10 GB spare.'],
        ['de', 'Nach diesem Download sind nur noch 4.7 GB frei auf D:\\models. Gib 5.3 GB frei, damit 10 GB Reserve bleiben.'],
        ['es-419', 'Esta descarga deja solo 4.7 GB libres en D:\\models. Libera 5.3 GB para conservar 10 GB de reserva.'],
        ['pt-BR', 'Este download deixa só 4.7 GB livres em D:\\models. Libere 5.3 GB para manter 10 GB de reserva.'],
    ])('one model that fits and leaves little says so in %s', (code, text) => {
        const [body] = serverConfirmRequest(figures(23.3, 28), translator(code), { oneModel: true }).body;
        expect(stripIsolates(body!).startsWith(text)).toBe(true);
        expect(body).not.toContain(QWEN);
    });

    it('one model in Arabic keeps the path and sizes left to right', () => {
        const [body] = serverConfirmRequest(figures(23.3, 28), translator('ar'), { oneModel: true }).body;
        expect(body).toContain('\u2066D:\\models\u2069');
        expect(body).toContain('\u206610 GB\u2069');
        expect(body).not.toContain(QWEN);
    });

    it('one model bigger than the free space says what it needs, and can still be downloaded', () => {
        const r = serverConfirmRequest({ ...figures(23.3, 20), free_up_gb: 13.3 }, translator('en'), { oneModel: true });
        expect(r.body).toEqual(['Needs 23.3 GB; only 20.0 GB free on D:\\models. Free 13.3 GB to keep 10 GB spare.']);
        expect(r.confirmLabel).toBe('Download anyway');
        expect(r.safeCancel).toBe(true);
    });

    it('one model without the figures, or several models, keep the PC\'s message', () => {
        const message = { code: 'low_disk', message: 'msg', acknowledge: 'acknowledge_low_disk' } as const;
        expect(serverConfirmRequest(message, t, { oneModel: true }).body).toEqual(['msg']);
        expect(serverConfirmRequest(figures(23.3, 28), t).body).toEqual([LOW_DISK.message]);
    });

    it('a model the PC names moves to the next line whole when it fits one', () => {
        const message = `Free 5.3 GB, or skip ${QWEN} (saves 23.3 GB).`;
        serverConfirmRequest({ ...figures(23.3, 28), message }, t);
        const font = { size: 16, heavy: false };
        const drawn = fitBreaks(drawnForms(message)?.broken ?? message, 288, font, font);
        expect(stripIsolates(drawn)).toContain(QWEN.replace(/-/g, '\u2011'));
    });

    it('a server no-fit says "use it anyway" with the server message', () => {
        const r = serverConfirmRequest({ code: 'no_fit', message: 'msg', acknowledge: 'acknowledge_no_fit' }, t);
        expect(r.confirmLabel).toBe('setup.confirm.useAnyway');
        expect(r.body).toEqual(['msg']);
    });
});

describe('logsByStage', () => {
    it('lists only stages with lines, the screen notes first, redrawn bars collapsed', () => {
        const run = { state: 'running', logs: { download: ['a 10%', 'a 20%', 'done'] } } as never;
        const out = logsByStage(run, { check: ['noted'] });
        expect(out).toEqual([
            { stage: 'check', lines: ['noted'] },
            { stage: 'download', lines: ['a 20%', 'done'] },
        ]);
    });
});
