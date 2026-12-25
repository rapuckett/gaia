// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it, vi } from 'vitest';
import { approvalCardCovered, spokenAllowCounts, uncoveredApprovalCard } from '../approvalCover';

function card(id: string, { armed = true, allow = true, into = document.body }: { armed?: boolean; allow?: boolean; into?: Element } = {}): HTMLElement {
    const section = document.createElement('section');
    section.className = 'perm-card';
    section.setAttribute('aria-labelledby', `perm-${id}`);
    if (armed) section.setAttribute('data-armed', 'true');
    section.innerHTML = `<div class="perm-card-head"></div><div class="perm-card-actions">${allow ? '<button class="perm-btn is-primary">Allow once</button>' : ''}<button class="perm-btn">Deny</button></div>`;
    into.appendChild(section);
    return section;
}

afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
});

describe('a spoken yes counts only as a click on Allow would', () => {
    it('counts on an armed, uncovered card that offers Allow', () => {
        card('c1');
        expect(spokenAllowCounts('c1')).toBe(true);
        expect(spokenAllowCounts('c2')).toBe(false);
    });

    it('does not count before the card arms, or when it offers no Allow', () => {
        card('c1', { armed: false });
        expect(spokenAllowCounts('c1')).toBe(false);
        document.body.innerHTML = '';
        card('c1', { allow: false });
        expect(spokenAllowCounts('c1')).toBe(false);
    });

    it('does not count while Settings or another modal covers the card', () => {
        card('c1');
        const settings = document.createElement('div');
        settings.setAttribute('role', 'dialog');
        settings.setAttribute('aria-modal', 'true');
        document.body.appendChild(settings);
        expect(spokenAllowCounts('c1')).toBe(false);
    });

    it('counts inside the voice screen, a modal that holds the card itself', () => {
        const voice = document.createElement('div');
        voice.setAttribute('aria-modal', 'true');
        document.body.appendChild(voice);
        card('c1', { into: voice });
        expect(spokenAllowCounts('c1')).toBe(true);
    });

    it("does not count while the voice screen's work-log sheet is open over it", () => {
        const voice = document.createElement('div');
        voice.setAttribute('aria-modal', 'true');
        document.body.appendChild(voice);
        card('c1', { into: voice });
        const sheet = document.createElement('aside');
        sheet.className = 'vs-sheet is-open';
        voice.appendChild(sheet);
        expect(spokenAllowCounts('c1')).toBe(false);
        sheet.className = 'vs-sheet';
        expect(spokenAllowCounts('c1')).toBe(true);
    });

    it('does not count on a card hidden from view', () => {
        const hidden = document.createElement('div');
        hidden.setAttribute('aria-hidden', 'true');
        document.body.appendChild(hidden);
        card('c1', { into: hidden });
        expect(uncoveredApprovalCard('c1')).toBeNull();
    });

    it('does not count under the sidebar drawer on a narrow window', () => {
        const el = card('c1');
        const sidebar = document.createElement('aside');
        sidebar.className = 'sb is-open';
        document.body.appendChild(sidebar);
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width') }));
        expect(approvalCardCovered(el)).toBe(true);
        vi.stubGlobal('matchMedia', () => ({ matches: false }));
        expect(approvalCardCovered(el)).toBe(false);
    });
});

describe('the cover check looks at the corners, not only the middles', () => {
    function laidOut(withRun: { left: number; top: number; right: number; bottom: number } | null) {
        const section = card('c1');
        const head = section.querySelector('.perm-card-head')!;
        if (withRun) head.innerHTML = '<pre class="perm-card-run"></pre>';
        const boxes = new Map<Element, { left: number; top: number; right: number; bottom: number }>([
            [head, { left: 10, top: 10, right: 310, bottom: 210 }],
            [section.querySelector('.perm-card-actions')!, { left: 10, top: 220, right: 310, bottom: 250 }],
        ]);
        if (withRun) boxes.set(head.querySelector('.perm-card-run')!, withRun);
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            const b = boxes.get(this) ?? { left: 0, top: 0, right: 0, bottom: 0 };
            return { ...b, x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top, toJSON: () => ({}) } as DOMRect;
        });
        return section;
    }

    function coverAt(cover: (x: number, y: number) => boolean, section: HTMLElement) {
        const outside = document.createElement('div');
        document.body.appendChild(outside);
        const inside = section.querySelector('.perm-card-head')!;
        const hits: Array<[number, number]> = [];
        document.elementFromPoint = (x: number, y: number) => {
            hits.push([x, y]);
            return cover(x, y) ? outside : inside;
        };
        return hits;
    }

    afterEach(() => {
        vi.restoreAllMocks();
        delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    });

    it("is covered when something sits over only a corner of the card's body", () => {
        const section = laidOut(null);
        coverAt((x, y) => x > 290 && y < 30, section);
        expect(approvalCardCovered(section)).toBe(true);
    });

    it("is covered when something sits over a corner of a command box inside the body", () => {
        const section = laidOut({ left: 40, top: 40, right: 200, bottom: 120 });
        coverAt((x, y) => x > 190 && x < 200 && y > 110 && y < 120, section);
        expect(approvalCardCovered(section)).toBe(true);
    });

    it('samples a command box only where it shows inside the body', () => {
        const section = laidOut({ left: 40, top: 150, right: 200, bottom: 600 });
        const hits = coverAt(() => false, section);
        expect(approvalCardCovered(section)).toBe(false);
        expect(hits.every(([, y]) => y <= 250)).toBe(true);
        expect(hits.some(([x, y]) => x > 190 && y > 200 && y < 210)).toBe(true);
    });
});

describe('a card that scrolls as one block', () => {
    const box = (top: number, bottom: number): DOMRect => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });

    /** The heading is scrolled above the card's window onto the page header; only its answers show. */
    function scrolled() {
        const el = document.createElement('section');
        el.className = 'perm-card';
        el.innerHTML = '<div class="perm-card-port"><div class="perm-card-head"></div><div class="perm-card-actions"><button>Allow once</button></div></div>';
        document.body.appendChild(el);
        const at = (selector: string, rect: DOMRect) => { el.querySelector<HTMLElement>(selector)!.getBoundingClientRect = () => rect; };
        el.getBoundingClientRect = () => box(100, 300);
        at('.perm-card-port', box(110, 290));
        at('.perm-card-head', box(0, 90));
        at('.perm-card-actions', box(150, 200));
        document.elementFromPoint = (_x: number, y: number) => (y >= 100 && y <= 300 ? el : document.body);
        return el;
    }
    const original = document.elementFromPoint;
    afterEach(() => { document.elementFromPoint = original; });

    it('is not covered by what lies past its own window', () => {
        const el = scrolled();
        el.setAttribute('data-whole', '');
        expect(approvalCardCovered(el)).toBe(false);
    });

    it('still counts a heading covered on a card whose rows stay put', () => {
        expect(approvalCardCovered(scrolled())).toBe(true);
    });
});
