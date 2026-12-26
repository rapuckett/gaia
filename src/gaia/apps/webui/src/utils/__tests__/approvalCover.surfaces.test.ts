// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Everything that floats over the page while presses go through it is either a cover, or listed here with why not.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { approvalCardHidden, CLICK_THROUGH } from '../approvalCover';

const NOT_COVERS: Record<string, string> = {
    '[data-theme="dark"] #root::after': 'a see-through grain',
    ':root[data-titlebar] body::before': 'the strip that drags the window',
    '.toast-dock': 'holds the toasts',
    '.undo-region': 'holds the Undo bar',
    '.mem-toast-container': "holds the Memory page's toasts",
};

const SRC = resolve(__dirname, '../..');

it('knows every floating surface that presses go through', () => {
    const found = new Set<string>();
    for (const file of readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.css'))) {
        const css = readFileSync(join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
            if (/position:\s*fixed/.test(body) && /pointer-events:\s*none/.test(body)) found.add(selector.trim());
        }
    }
    const covers = CLICK_THROUGH.split(', ').map((part) => part.replace(' > *', ''));
    expect([...found].filter((selector) => !covers.includes(selector) && !(selector in NOT_COVERS))).toEqual([]);
    expect(found).toContain('.toast');
});

describe('over an approval card', () => {
    afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });
    const at = (el: Element, left: number, top: number, right: number, bottom: number) => { el.getBoundingClientRect = () => new DOMRect(left, top, right - left, bottom - top); };
    const card = () => {
        document.body.innerHTML = '<section class="perm-card"><div class="perm-card-head"></div><div class="perm-card-actions"></div></section>';
        const el = document.querySelector('.perm-card')!;
        at(el, 0, 0, 320, 260);
        at(el.querySelector('.perm-card-head')!, 10, 10, 310, 170);
        at(el.querySelector('.perm-card-actions')!, 10, 220, 310, 250);
        return el;
    };

    it.each([
        ['toast', 'passing'], ['undo-bar', 'passing'], ['mem-toast', 'passing'],
        ['toast toast-dismissible', 'covered'], ['info-bubble', 'covered'], ['skill-tip', 'covered'], ['drag-overlay', 'covered'],
    ])('%s counts while it is drawn there', (name, why) => {
        const el = card();
        const over = document.createElement('div');
        over.className = name;
        document.body.append(over);
        at(over, 100, 100, 200, 140);
        expect(approvalCardHidden(el)).toBe(why);
        for (const [part, value] of [['opacity', '0'], ['visibility', 'hidden']] as const) {
            over.style[part] = value;
            expect(approvalCardHidden(el), part).toBeNull();
            over.style[part] = '';
        }
        at(over, 100, 171, 200, 219);
        expect(approvalCardHidden(el), 'between the request and its answers').toBeNull();
        at(over, 310, 0, 500, 260);
        expect(approvalCardHidden(el), 'touching its edge').toBeNull();
    });

    it('a message on its way to the chat counts where its copy is, not where it lands', () => {
        const el = card();
        const flight = document.createElement('div');
        flight.className = 'send-flight';
        const copy = document.createElement('div');
        flight.append(copy);
        document.body.append(flight);
        at(flight, 100, 100, 200, 140);
        at(copy, 100, 400, 200, 440);
        expect(approvalCardHidden(el)).toBeNull();
        at(copy, 100, 100, 200, 140);
        expect(approvalCardHidden(el)).toBe('passing');
    });
});
