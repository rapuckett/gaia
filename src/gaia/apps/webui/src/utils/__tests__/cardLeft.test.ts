// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stripIsolates } from '../../i18n/registry';
import { translator } from '../../i18n/useT';
import { cardLeft, linesLeftOut } from '../cardLeft';

const rect = (el: Element): DOMRect => {
    const [top, bottom] = (el.closest('[data-at]')?.getAttribute('data-at') ?? '0 0').split(' ').map(Number);
    return new DOMRect(0, top, 100, bottom - top);
};

function body(html: string): HTMLElement {
    const el = document.createElement('div');
    el.innerHTML = html;
    document.body.append(el);
    for (const box of el.querySelectorAll<HTMLElement>('pre')) {
        const [scroll, client] = box.dataset.size!.split(' ').map(Number);
        Object.defineProperty(box, 'scrollHeight', { value: scroll });
        Object.defineProperty(box, 'clientHeight', { value: client });
        box.style.lineHeight = '20px';
    }
    return el;
}

const drawn = { el: Element.prototype.getBoundingClientRect, range: Range.prototype.getClientRects };

beforeEach(() => {
    Element.prototype.getBoundingClientRect = function (this: Element) { return rect(this); };
    Range.prototype.getClientRects = function (this: Range) { return [rect(this.startContainer.parentElement!)] as unknown as DOMRectList; };
});
afterEach(() => {
    Element.prototype.getBoundingClientRect = drawn.el;
    Range.prototype.getClientRects = drawn.range;
    document.body.innerHTML = '';
});

describe('what a card still holds under its view', () => {
    it('counts the drawn lines under the edge, words side by side as one', () => {
        const el = body('<p data-at="0 20">a</p><dt data-at="90 110">name</dt><dd data-at="92 112">value</dd><p data-at="120 140">b</p>');
        expect(cardLeft(el, 100)).toEqual({ files: false, n: 2 });
        expect(cardLeft(el, 112)).toEqual({ files: false, n: 1 });
        expect(cardLeft(el, 140)).toEqual({ files: false, n: 0 });
    });

    it('counts the lines a box hides, under its own edge and the view\'s', () => {
        const el = body('<pre data-at="0 100" data-size="400 100">x</pre>');
        expect(cardLeft(el, 200)!.n).toBe(15);
        expect(cardLeft(el, 60)!.n).toBe(17);
        el.querySelector('pre')!.scrollTop = 300;
        expect(cardLeft(el, 200)!.n).toBe(0);
    });

    it("never counts a box's padding as a line", () => {
        const el = body('<pre data-at="100 140" data-size="40 40" style="padding: 10px">x</pre>');
        expect(cardLeft(el, 60)!.n).toBe(1);
        expect(cardLeft(el, 135)!.n).toBe(0);
    });

    it("leaves out GAIA's own rows, labels, notes and buttons, and what is not drawn", () => {
        const own = ['perm-card-below', 'visually-hidden', 'perm-card-rest', 'perm-card-pair', 'perm-card-box-title', 'perm-card-change-label', 'perm-card-risk'];
        const el = body(`${own.map((name, i) => `<div class="${name}"><p data-at="${210 + 30 * i} ${230 + 30 * i}">x</p></div>`).join('')}<button data-at="500 520">Show less</button><p data-at="540 560">b</p>`);
        expect(cardLeft(el, 200)).toEqual({ files: false, n: 1 });
        expect(cardLeft(el, 560)!.n).toBe(0);
    });

    it('counts files until their names have all shown, then lines', () => {
        const el = body('<ul class="perm-files" data-at="0 60"><li><bdi class="perm-path" data-at="0 20">a</bdi></li><li><bdi class="perm-path" data-at="40 60">b</bdi></li><li><bdi class="perm-path" data-at="80 100">c</bdi></li></ul><p data-at="240 260">b</p>');
        expect(cardLeft(el, 200)).toEqual({ files: true, n: 1 });
        expect(cardLeft(el, 50)).toEqual({ files: true, n: 2 });
        el.querySelector('ul')!.setAttribute('data-at', '0 100');
        expect(cardLeft(el, 200)).toEqual({ files: false, n: 1 });
    });

    it('counts the lines a collapsed preview leaves out with those under the view', () => {
        const el = body('<pre data-at="0 100" data-size="100 100" data-rest="380" data-rest-long="20">x</pre>');
        Object.defineProperty(el.querySelector('pre')!, 'clientWidth', { value: 400 });
        expect(cardLeft(el, 60)).toEqual({ files: false, n: 382 });
        expect(cardLeft(el, 200)).toEqual({ files: false, n: 380 });
        el.querySelector('pre')!.dataset.restLong = '900';
        expect(cardLeft(el, 60)).toBeNull();
    });

    it('counts files, then nothing, while a file in the list is closed', () => {
        const row = (name: string, at: string, open: boolean) => `<li><button class="perm-file" aria-expanded="${open}"><bdi class="perm-path" data-at="${at}">${name}</bdi></button>${open ? '<pre data-at="20 60" data-size="200 40">x</pre>' : ''}</li>`;
        const el = body(`<ul class="perm-files" data-at="0 100">${row('a', '0 20', true)}${row('b', '60 80', false)}</ul><p data-at="240 260">b</p>`);
        expect(cardLeft(el, 70)).toEqual({ files: true, n: 1 });
        expect(cardLeft(el, 200)).toBeNull();
        el.querySelector('[aria-expanded="false"]')!.setAttribute('aria-expanded', 'true');
        expect(cardLeft(el, 200)).toEqual({ files: false, n: 9 });
    });

    it("counts an opened file's text under the list's own edge", () => {
        const el = body('<ul class="perm-files" data-at="0 100"><li><bdi class="perm-path" data-at="0 20">a</bdi><pre data-at="40 240" data-size="200 200" data-rest="30" data-rest-long="20">x</pre></li></ul>');
        Object.defineProperty(el.querySelector('pre')!, 'clientWidth', { value: 400 });
        expect(cardLeft(el, 400)).toEqual({ files: false, n: 37 });
    });
});

it('says how many lines a preview leaves out, and how long the longest may be drawn', () => {
    expect(linesLeftOut(['a', 'b'], 2)).toEqual({});
    expect(linesLeftOut(['a very long first line', 'bb', '\tc', 'مد'], 1)).toEqual({ 'data-rest': 3, 'data-rest-long': 9 });
});

it.each([
    ['ar', ['… سطر آخر', '… سطران آخران', '… 3 أسطر أخرى', '… 11 سطرًا آخر', '… 100 سطر آخر'], ['… ملف آخر', '… ملفان آخران', '… 3 ملفات أخرى', '… 11 ملفًا آخر', '… 100 ملف آخر']],
    ['de', ['… 1 weitere Zeile', '… 2 weitere Zeilen', '… 3 weitere Zeilen', '… 11 weitere Zeilen', '… 100 weitere Zeilen'], ['… 1 weitere Datei', '… 2 weitere Dateien', '… 3 weitere Dateien', '… 11 weitere Dateien', '… 100 weitere Dateien']],
    ['en', ['… 1 more line', '… 2 more lines', '… 3 more lines', '… 11 more lines', '… 100 more lines'], ['… 1 more file', '… 2 more files', '… 3 more files', '… 11 more files', '… 100 more files']],
    ['es-419', ['… 1 línea más', '… 2 líneas más', '… 3 líneas más', '… 11 líneas más', '… 100 líneas más'], ['… 1 archivo más', '… 2 archivos más', '… 3 archivos más', '… 11 archivos más', '… 100 archivos más']],
    ['pt-BR', ['… mais 1 linha', '… mais 2 linhas', '… mais 3 linhas', '… mais 11 linhas', '… mais 100 linhas'], ['… mais 1 arquivo', '… mais 2 arquivos', '… mais 3 arquivos', '… mais 11 arquivos', '… mais 100 arquivos']],
] as const)('says how many lines and files are left in the forms %s uses', (locale, lines, files) => {
    const t = translator(locale);
    const said = (base: 'msg.moreLines' | 'msg.moreFiles') => [1, 2, 3, 11, 100].map((n) => stripIsolates(t.bare(n === 1 ? `${base}.one` : `${base}.other`, { n })));
    expect(said('msg.moreLines')).toEqual(lines);
    expect(said('msg.moreFiles')).toEqual(files);
});
