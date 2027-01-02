// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerInView, approvalCardCovered, approvalCardHidden, cutLineCover, noticeRead, showAnswer, spokenAllowCounts, toWholeLine, uncoveredApprovalCard, watchCovers } from '../approvalCover';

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

describe('the line of text the foot of a card cuts', () => {
    /** A card whose foot starts 60 down, over text lines at the given heights, under a heading that ends at `heading`. */
    function pinned(lines: Array<[number, number]>, heading = 20, scrolls = true) {
        const el = card('c1');
        if (scrolls) el.setAttribute('data-scrolls', 'true');
        el.innerHTML = '<div class="perm-card-head"><h2 class="perm-card-title">Run this?</h2><p>Warning</p></div><div class="perm-card-foot"><p class="perm-card-down">Zoom out</p></div>';
        const box = (top: number, bottom: number) => ({ left: 0, right: 100, width: 100, top, bottom, height: bottom - top }) as DOMRect;
        el.querySelector('.perm-card-foot')!.getBoundingClientRect = () => box(60, 80);
        el.querySelector('h2')!.getBoundingClientRect = () => box(heading - 20, heading);
        vi.spyOn(document, 'createRange').mockImplementation(() => {
            let of: Node | null = null;
            return { selectNodeContents: (node: Node) => { of = node; }, getClientRects: () => (of?.textContent === 'Warning' ? lines : of?.textContent === 'Run this?' ? [[heading - 20, heading]] : [[50, 70]]).map(([a, b]) => box(a, b)) } as unknown as Range;
        });
        return cutLineCover(el);
    }
    afterEach(() => { vi.restoreAllMocks(); });

    it('is covered whole, with room to fade', () => expect(pinned([[30, 46], [48, 64]])).toBe(15));
    it('is nothing where every line shows whole', () => expect(pinned([[28, 44], [44, 60], [62, 78]])).toBe(0));
    it('leaves the heading clear', () => expect(pinned([[48, 64]], 50)).toBe(10));
    it('is covered where nothing else shows whole either', () => expect(pinned([[48, 64]], -5)).toBe(15));
    it('shows in part where it is taller than the room', () => expect(pinned([[-20, 64]], -25)).toBe(0));
    it('is scrolled to where nothing shows whole, in the direction the card went', () => {
        pinned([[-10, 6], [48, 64]], -15);
        const el = document.querySelector('.perm-card')!;
        expect([toWholeLine(el, false), toWholeLine(el, true)]).toEqual([48, -10]);
    });
    it('is left where it is beside one that shows whole', () => {
        pinned([[-10, 6], [20, 36], [48, 64]], -15);
        expect(toWholeLine(document.querySelector('.perm-card')!, false)).toBe(0);
    });
    it('is scrolled to where one as tall as the room is whole, and stays there', () => {
        pinned([[-40, -24], [17.6, 78.4]], -45);
        const el = document.querySelector('.perm-card')!;
        expect(toWholeLine(el, false)).toBe(18);
        vi.restoreAllMocks();
        document.body.innerHTML = '';
        expect(pinned([[-58, -42], [-0.4, 60.4]], -63)).toBe(0);
        const there = document.querySelector('.perm-card')!;
        expect([toWholeLine(there, false), toWholeLine(there, true)]).toEqual([0, 0]);
    });
    it('is nothing on a card that keeps its answers pinned', () => expect(pinned([[48, 64]], 20, false)).toBe(0));
});

describe('the warnings of a script card', () => {
    /** A body showing 0 to 100 under a heading of 20, with the warnings `at` a distance down what it scrolls. */
    function scrolling(at: number, height: number, content = 400) {
        const el = card('c1');
        const body = el.querySelector<HTMLElement>('.perm-card-head')!;
        body.innerHTML = '<h2 class="perm-card-title"></h2><div class="perm-card-notice"></div>';
        const box = (top: number, tall: number) => ({ left: 0, right: 100, top, bottom: top + tall, height: tall, width: 100 }) as DOMRect;
        el.getBoundingClientRect = () => box(0, 140);
        body.getBoundingClientRect = () => box(0, 100);
        body.querySelector('h2')!.getBoundingClientRect = () => box(0, 20);
        body.querySelector('.perm-card-notice')!.getBoundingClientRect = () => box(at - body.scrollTop, height);
        Object.defineProperty(body, 'clientHeight', { value: 100 });
        Object.defineProperty(body, 'scrollHeight', { value: content });
        return { el, body };
    }

    it('are read once they were whole in view, and stay read', () => {
        const { el, body } = scrolling(300, 40);
        expect(noticeRead(el)).toBe(false);
        body.scrollTop = 200;
        expect(noticeRead(el)).toBe(false);
        body.scrollTop = 250;
        expect(noticeRead(el)).toBe(true);
        body.scrollTop = 0;
        expect(noticeRead(el)).toBe(true);
    });

    it.each([['from above', 0, 300, 40], ['from below, under the heading', 295, 300, 40]])('are brought into view %s', (_, from, at, height) => {
        const { el, body } = scrolling(at, height);
        body.scrollTop = from;
        expect(noticeRead(el, true)).toBe(false);
        expect(noticeRead(el)).toBe(true);
    });

    it('are read part by part when too tall to show whole', () => {
        const { el, body } = scrolling(200, 150);
        expect(noticeRead(el, true)).toBe(false);
        expect(body.scrollTop).toBe(180);
        expect(noticeRead(el, true)).toBe(false);
        expect(body.scrollTop).toBe(260);
        expect(noticeRead(el)).toBe(true);
    });

    it('are not read by their end alone when too tall to show whole', () => {
        const { el, body } = scrolling(200, 150);
        body.scrollTop = 260;
        expect(noticeRead(el)).toBe(false);
        expect(noticeRead(el, true)).toBe(false);
        expect(body.scrollTop).toBe(180);
    });

    it('are read before a spoken yes counts', () => {
        const { body } = scrolling(300, 40);
        expect(spokenAllowCounts('c1')).toBe(false);
        body.scrollTop = 250;
        expect(spokenAllowCounts('c1')).toBe(true);
    });

    it('hold back nothing where they stay in place above the answers', () => {
        const el = card('c1');
        el.insertBefore(Object.assign(document.createElement('div'), { className: 'perm-card-notice' }), el.querySelector('.perm-card-actions'));
        expect(noticeRead(el)).toBe(true);
    });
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

    it.each([
        ['above the answers', '.perm-card-option', { left: 10, top: 212, right: 310, bottom: 218 }],
        ['in the body', '.perm-card-head .perm-card-pair', { left: 40, top: 150, right: 200, bottom: 180 }],
    ])('is covered when something sits over only the lasting choice, %s', (_, part, box) => {
        const section = laidOut(null);
        const pair = document.createElement('div');
        pair.className = part === '.perm-card-option' ? 'perm-card-option' : 'perm-card-pair';
        if (part === '.perm-card-option') section.querySelector('.perm-card-actions')!.before(pair);
        else section.querySelector('.perm-card-head')!.append(pair);
        pair.getBoundingClientRect = () => ({ ...box, width: box.right - box.left, height: box.bottom - box.top }) as DOMRect;
        coverAt((x, y) => x > box.left && x < box.right && y > box.top && y < box.bottom, section);
        expect(approvalCardCovered(section)).toBe(true);
    });

    it('tells a card the window has no room for from one something sits over', () => {
        const section = laidOut(null);
        const cardIs = (height: number) => { section.getBoundingClientRect = () => ({ left: 0, top: 0, right: 320, bottom: height, width: 320, height }) as DOMRect; };
        cardIs(260);
        coverAt((_, y) => y > 240, section);
        expect(approvalCardHidden(section)).toBe('covered');
        // The same corner, cut off by the card's own edge.
        cardIs(230);
        expect(approvalCardHidden(section)).toBe('small');
        vi.stubGlobal('innerHeight', 230);
        coverAt(() => false, section);
        expect(approvalCardHidden(section)).toBe('small');
        const modal = document.createElement('div');
        modal.setAttribute('aria-modal', 'true');
        document.body.appendChild(modal);
        expect(approvalCardHidden(section)).toBe('covered');
    });

    it('tells the menu button, which nobody can close, from something that can be closed', () => {
        const section = laidOut(null);
        section.getBoundingClientRect = () => ({ left: 0, top: 0, right: 320, bottom: 260, width: 320, height: 260 }) as DOMRect;
        const button = document.createElement('button');
        button.className = 'sidebar-toggle';
        const cover = document.createElement('div');
        document.body.append(button, cover);
        const over = (corner: Element, rest: Element = section) => { document.elementFromPoint = (x, y) => (x < 40 && y < 40 ? corner : y > 200 ? rest : section); };
        over(button);
        expect(approvalCardHidden(section)).toBe('menu');
        expect(approvalCardCovered(section)).toBe(true);
        over(button, cover);
        expect(approvalCardHidden(section)).toBe('covered');
    });

    it('samples a command box only where it shows inside the body', () => {
        const section = laidOut({ left: 40, top: 150, right: 200, bottom: 600 });
        const hits = coverAt(() => false, section);
        expect(approvalCardCovered(section)).toBe(false);
        expect(hits.every(([, y]) => y <= 250)).toBe(true);
        expect(hits.some(([x, y]) => x > 190 && y > 200 && y < 210)).toBe(true);
    });
});

describe('an Allow that scrolls with its card', () => {
    const at = (el: Element, top: number, bottom: number) => {
        el.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top, x: 0, y: top, toJSON: () => '' }) as DOMRect;
    };
    it('does not take a spoken yes while it is out of view', () => {
        document.body.innerHTML = '<section class="perm-card" aria-labelledby="perm-s1" data-armed><div class="perm-card-head" data-loose>'
            + '<button class="perm-btn is-primary">Allow once</button></div></section>';
        const card = document.querySelector('section')!;
        const allow = card.querySelector('button')!;
        at(card, 0, 100);
        at(card.querySelector('.perm-card-head')!, 0, 100);
        at(allow, 140, 170);
        expect(spokenAllowCounts('s1')).toBe(false);
        at(allow, 60, 90);
        expect(spokenAllowCounts('s1')).toBe(true);
    });
});

describe('an answer counts once its label is on screen', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    const pair = ({ el, allow }: { el: HTMLElement; allow: Element }): [HTMLElement, Element] => [el, allow];
    /**
     * A card scrolling as a whole, its room from 0 to `room`, over a button from `top` to `top + height` with its
     * lines of text at the given heights from the button's own top. `content` is how tall all of it is.
     */
    function scrolled({ room, top, height = 44, lines = [[14, 30]], content = 300, at = 100 }: { room: number; top: number; height?: number; lines?: Array<[number, number]>; content?: number; at?: number }) {
        const el = card('c1');
        el.setAttribute('data-scrolls', 'true');
        const foot = document.createElement('div');
        foot.className = 'perm-card-foot';
        foot.append(el.querySelector('.perm-card-actions')!);
        el.append(foot);
        const allow = foot.querySelector('.is-primary')!;
        el.querySelector('.perm-card-head')!.append(allow);
        let scroll = at;
        const box = (from: number, to: number) => ({ left: 0, right: 100, width: 100, top: from, bottom: to, height: to - from }) as DOMRect;
        const moved = () => top - (scroll - at);
        el.getBoundingClientRect = () => box(0, room + 47);
        foot.getBoundingClientRect = () => box(room, room + 47);
        allow.getBoundingClientRect = () => box(moved(), moved() + height);
        Object.defineProperty(allow, 'scrollIntoView', { value: () => {} });
        Object.defineProperties(el, {
            scrollHeight: { value: content }, clientHeight: { value: room + 47 },
            scrollTop: { get: () => scroll, set: (y: number) => { scroll = Math.max(0, Math.min(y, content - room - 47)); } },
        });
        vi.spyOn(document, 'createRange').mockImplementation(() => {
            let of: Node | null = null;
            return { selectNodeContents: (node: Node) => { of = node; }, getClientRects: () => (of && allow.contains(of) ? lines.map(([a, b]) => box(moved() + a, moved() + b)) : []) } as unknown as Range;
        });
        return { el, allow };
    }

    it.each([['under', 19], ['over', -47]])('not where the room is under 25px and it is just out of view, %s it', (_, top) => {
        const { el, allow } = scrolled({ room: 16, top });
        expect(answerInView(el, allow)).toBe(false);
    });
    it('not where a strip of it shows at the end, without its label', () => {
        const { el, allow } = scrolled({ room: 9, top: -36, content: 156 });
        expect(answerInView(el, allow)).toBe(false);
    });
    it('not where its label is cut by more than a pixel', () => {
        expect(answerInView(...pair(scrolled({ room: 20, top: -16 })))).toBe(false);
        document.body.innerHTML = '';
        expect(answerInView(...pair(scrolled({ room: 20, top: -15 })))).toBe(true);
    });
    it('where the whole of it shows', () => {
        expect(answerInView(...pair(scrolled({ room: 60, top: 10 })))).toBe(true);
    });
    it('not where its label shows but more of it could', () => {
        expect(answerInView(...pair(scrolled({ room: 60, top: 25 })))).toBe(false);
    });
    it('where both lines of its label show, if the room holds two', () => {
        const lines: Array<[number, number]> = [[5, 21], [23, 39]];
        expect(answerInView(...pair(scrolled({ room: 36, top: 0, lines })))).toBe(false);
        document.body.innerHTML = '';
        expect(answerInView(...pair(scrolled({ room: 36, top: -4, lines })))).toBe(true);
    });
    it('where the first line shows, if the room holds only one', () => {
        const lines: Array<[number, number]> = [[5, 21], [23, 39]];
        expect(answerInView(...pair(scrolled({ room: 20, top: -4, lines })))).toBe(true);
        document.body.innerHTML = '';
        expect(answerInView(...pair(scrolled({ room: 20, top: -22, lines })))).toBe(false);
    });
    it.each([[16, 19], [16, -47], [15, 30], [20, -30]])('after a press brings its label there (room %i, top %i)', (room, top) => {
        const { el, allow } = scrolled({ room, top, content: 400 });
        expect(answerInView(el, allow)).toBe(false);
        showAnswer(el, allow);
        expect(answerInView(el, allow)).toBe(true);
    });
    it('where the card stops by itself, with every piece of a line in view', () => {
        const { el, allow } = scrolled({ room: 19, top: -15.4, lines: [[14, 30], [15.6, 28]] });
        expect(toWholeLine(el, false)).toBe(-2);
        el.scrollTop += toWholeLine(el, false);
        expect(toWholeLine(el, false)).toBe(0);
        expect(answerInView(el, allow)).toBe(true);
    });
    it('and a room too low for a line of it asks for a larger window', () => {
        const { el } = scrolled({ room: 9, top: -36 });
        expect(approvalCardHidden(el)).toBe('small');
        document.body.innerHTML = '';
        expect(approvalCardHidden(scrolled({ room: 15, top: -14 }).el)).toBeNull();
    });
});

describe('something over the card that goes away', () => {
    const settled = () => new Promise((done) => { setTimeout(done, 40); });
    function dialog(): { wrap: HTMLElement; panel: HTMLElement } {
        const wrap = document.createElement('div');
        wrap.className = 'presence';
        const panel = document.createElement('div');
        panel.setAttribute('aria-modal', 'true');
        wrap.appendChild(panel);
        document.body.appendChild(wrap);
        return { wrap, panel };
    }

    it('still covers the card while it fades out', () => {
        const el = card('c1');
        const { wrap } = dialog();
        wrap.className = 'presence is-exiting';
        wrap.setAttribute('aria-hidden', 'true');
        wrap.setAttribute('inert', '');
        expect(approvalCardHidden(el)).toBe('covered');
        expect(spokenAllowCounts('c1')).toBe(false);
        wrap.remove();
        expect(approvalCardHidden(el)).toBeNull();
    });

    it('is told as it starts to leave and once it has left, and not as it comes', async () => {
        const el = card('c1');
        const gone = vi.fn();
        const stop = watchCovers(el, gone);
        const { wrap } = dialog();
        await settled();
        expect(gone).not.toHaveBeenCalled();
        wrap.className = 'presence is-exiting';
        await settled();
        expect(gone).toHaveBeenCalledTimes(1);
        wrap.remove();
        await settled();
        expect(gone).toHaveBeenCalledTimes(2);
        stop();
        dialog().wrap.remove();
        await settled();
        expect(gone).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['a sheet', 'vs-sheet is-open', 'vs-sheet', false],
        ['the sidebar', 'sb is-open', 'sb', true],
    ])('is told for %s, which stays on the page', async (_, open, closed, narrow) => {
        vi.stubGlobal('matchMedia', () => ({ matches: narrow }));
        const el = card('c1');
        const panel = document.createElement('aside');
        panel.className = open;
        document.body.appendChild(panel);
        const gone = vi.fn();
        const stop = watchCovers(el, gone);
        panel.className = closed;
        await settled();
        expect(gone).toHaveBeenCalledTimes(1);
        stop();
    });

    describe('something small over the card', () => {
        let over: Element | null = null;
        let running: Array<Partial<Animation>> = [];
        const doc = document as unknown as { elementFromPoint?: unknown; getAnimations?: unknown };
        const laid = () => {
            const el = card('c1');
            for (const part of [el, el.querySelector('.perm-card-actions')!]) part.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }) as DOMRect;
            doc.elementFromPoint = () => over ?? el;
            doc.getAnimations = () => running;
            return el;
        };
        const menu = () => { over = document.createElement('div'); document.body.append(over); return over; };
        const leave = () => { over!.remove(); over = null; };
        const moving = (el: Element, endTime: number) => {
            let end = () => {};
            const finished = new Promise<void>((done) => { end = done; });
            running = [{ playState: 'running', finished: finished as unknown as Promise<Animation>, effect: { target: el.parentElement, getComputedTiming: () => ({ endTime }) } as unknown as AnimationEffect }];
            return () => { running = []; end(); };
        };
        afterEach(() => { over = null; running = []; delete doc.elementFromPoint; delete doc.getAnimations; });

        it('is told once it goes, though the card keeps the class it came in with', async () => {
            const el = laid();
            document.body.className = 'presence is-entering';
            const gone = vi.fn();
            const stop = watchCovers(el, gone);
            menu();
            await settled();
            expect(gone).not.toHaveBeenCalled();
            leave();
            await settled();
            expect(gone).toHaveBeenCalledTimes(1);
            stop();
            document.body.className = '';
        });

        it('looks for it once the card has come in', async () => {
            const el = laid();
            const end = moving(el, 200);
            const gone = vi.fn();
            const stop = watchCovers(el, gone);
            menu();
            await settled();
            end();
            await settled();
            expect(gone).not.toHaveBeenCalled();
            leave();
            await settled();
            expect(gone).toHaveBeenCalledTimes(1);
            stop();
        });

        it('still looks for it while a surface around the card pulses without end', async () => {
            const el = laid();
            moving(el, Infinity);
            const gone = vi.fn();
            const stop = watchCovers(el, gone);
            menu();
            await settled();
            leave();
            await settled();
            expect(gone).toHaveBeenCalledTimes(1);
            stop();
        });

        it('is not told while it stays and changes', async () => {
            const el = laid();
            const gone = vi.fn();
            const stop = watchCovers(el, gone);
            const clock = menu();
            for (let i = 0; i < 5; i++) {
                clock.className = `tick-${i}`;
                clock.replaceChildren(document.createElement('span'));
                await settled();
            }
            expect(gone).not.toHaveBeenCalled();
            stop();
        });
    });

    it('is told of a press on something small over the card, and not of one on the card or beside it', () => {
        const el = card('c1');
        el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 100 }) as DOMRect;
        const menu = document.createElement('div');
        document.body.appendChild(menu);
        const gone = vi.fn();
        const stop = watchCovers(el, gone);
        const press = (on: Element, clientX: number) => on.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY: 50 }));
        press(el, 50);
        press(menu, 150);
        expect(gone).not.toHaveBeenCalled();
        press(menu, 50);
        expect(gone).toHaveBeenCalledTimes(1);
        stop();
    });
});
