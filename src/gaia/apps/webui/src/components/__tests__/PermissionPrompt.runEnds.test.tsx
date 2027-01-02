// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// A short command or script is seen to the end of its last line before anything on the card allows it.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import { useChatStore } from '../../stores/chatStore';
import { spokenAllowCounts } from '../../utils/approvalCover';
import { APPROVAL_ARM_MS, SHORT_RUN_LINES, isShortRun } from '../../utils/permissionPrompts.core';
import type { GaiaNotification } from '../../types/agent';
import { announce } from '../../test/announcerMock';

const fit = vi.hoisted(() => ({ more: false, short: false, scrolls: false }));
vi.mock('../../hooks/useCardFit', () => ({
    useCardFit: () => ({ ...fit, begun: true, left: fit.more ? { files: false, n: 8 } : null, small: fit.short || fit.scrolls, allowSeen: true, refit: () => fit.more }),
}));

vi.mock('../LiveAnnouncer', () => import('../../test/announcerMock'));

const LINE = 20;
const TITLE = 30;
/** The most of the box that shows. */
let boxHeight = 100;
const viewHeight = 300;

// jsdom lays nothing out: a body with its box under the title, and the lines of that box.
const tall = (text: string | null) => (text?.includes('long last') ? 400 : LINE);
const linesIn = (box: Element) => [...box.querySelectorAll('.perm-run-line')];
const contentOf = (box: Element) => linesIn(box).reduce((sum, line) => sum + tall(line.textContent), 0);
const viewOf = (el: Element) => el.closest('.perm-card[data-scrolls], .perm-card-head')!;
function topOf(el: Element): number {
    if (el.matches('.perm-card-run')) return TITLE - el.closest('.perm-card-head')!.scrollTop - (el.closest<HTMLElement>('.perm-card[data-scrolls]')?.scrollTop ?? 0);
    if (el.matches('.perm-run-line')) {
        const box = el.closest('.perm-card-run')!;
        const before = linesIn(box).slice(0, linesIn(box).indexOf(el));
        return topOf(box) - box.scrollTop + before.reduce((sum, line) => sum + tall(line.textContent), 0);
    }
    return 0;
}
function heightOf(el: Element): number {
    if (el.matches('.perm-card-run')) return Math.min(boxHeight, contentOf(el));
    if (el.matches('.perm-run-line')) return tall(el.textContent);
    if (el.matches('.perm-card-title')) return TITLE;
    return el.matches('.perm-card, .perm-card-head') ? viewHeight : 0;
}
function contentHeight(el: Element): number {
    if (el.matches('.perm-card-run')) return contentOf(el);
    if (!el.matches('.perm-card, .perm-card-head')) return 0;
    const box = el.querySelector('.perm-card-run');
    return Math.max(viewHeight, TITLE + (box ? heightOf(box) : 0) + LINE);
}

const respond = vi.fn().mockResolvedValue(undefined);
const original = useNotificationStore.getState().respondToPermission;

beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(fit, { more: false, short: false, scrolls: false });
    boxHeight = 100;
    respond.mockClear();
    useNotificationStore.setState({ notifications: [], respondToPermission: respond });
    useChatStore.setState({ locale: 'en' });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const [top, height] = [topOf(this), heightOf(this)];
        return { left: 0, right: 400, width: 400, x: 0, y: top, top, height, bottom: top + height } as DOMRect;
    });
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) { return contentHeight(this); });
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) { return heightOf(this); });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return heightOf(this); });
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
        return this.matches('.perm-run-line') ? topOf(this) - topOf(this.closest('.perm-card-run')!) + this.closest('.perm-card-run')!.scrollTop : 0;
    });
    const at = new WeakMap<Element, number>();
    vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function (this: Element) { return at.get(this) ?? 0; });
    vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function (this: Element, y: number) {
        at.set(this, Math.max(0, Math.min(y, this.scrollHeight - this.clientHeight)));
        this.dispatchEvent(new Event('scroll'));
    });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    useNotificationStore.setState({ notifications: [], respondToPermission: original });
});

const lines = (count: number, last = 'last') => [...Array.from({ length: count - 1 }, (_, i) => `echo ${i + 1}`), last].join('\n');
const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(APPROVAL_ARM_MS + 200); });
async function show(toolArgs: Record<string, unknown>, tool = 'run_shell_command', ready = wait) {
    useNotificationStore.getState().addNotification({
        id: 'p1', type: 'permission_request', agentId: 's', sessionId: 's', agentName: 'GAIA', title: '', message: '',
        timestamp: 1, read: false, dismissed: false, priority: 'high', tool, toolArgs,
    } as GaiaNotification);
    render(<PermissionPrompt sessionId="s" />);
    await ready();
    return screen.getByRole('alertdialog').querySelector<HTMLElement>('.perm-card-run')!;
}
const button = (name: string) => screen.getByRole('button', { name });
const mouse = (name = 'Allow once') => fireEvent.click(button(name), { detail: 1 });
const key = () => fireEvent.click(button('Allow once'), { detail: 0 });
const scroll = (box: Element, y: number) => act(async () => { box.scrollTop = y; });

describe('a short command', () => {
    it.each(['command', 'script', 'argv'])('given to a tool GAIA does not know as %s waits for its end', async (name) => {
        await show({ [name]: lines(12) }, 'frob_widget');
        mouse();
        expect(respond).not.toHaveBeenCalled();
    });

    it.each(['command', 'cmd', 'argv', 'script', 'code', 'check'])('given as %s in a list that is not all text waits for its end', async (name) => {
        await show({ [name]: ['echo', 3, ...Array.from({ length: 10 }, (_, i) => `part ${i}`)] }, 'frob_widget');
        mouse();
        expect(respond).not.toHaveBeenCalled();
    });

    it('waits for nothing at the end of a list that runs nothing', async () => {
        await show({ notes: ['echo', 3, ...Array.from({ length: 10 }, (_, i) => `part ${i}`)] }, 'frob_widget');
        mouse();
        expect(respond).toHaveBeenCalledWith('p1', 'allow');
    });

    it('is allowed once its last line has been in view, whatever shows then', async () => {
        const box = await show({ command: lines(12) });
        expect(spokenAllowCounts('p1')).toBe(false);
        await scroll(box, 100);
        expect(spokenAllowCounts('p1')).toBe(false);
        await scroll(box, 140);
        await scroll(box, 0);
        await wait();
        expect(spokenAllowCounts('p1')).toBe(true);
        mouse();
        expect(respond).toHaveBeenCalledWith('p1', 'allow');
    });

    it('is scrolled to its end by a press on Allow, and a press after the wait counts', async () => {
        const box = await show({ command: lines(12) });
        mouse();
        expect(box.scrollTop).toBe(140);
        mouse();
        expect(respond).not.toHaveBeenCalled();
        await wait();
        mouse();
        expect(respond).toHaveBeenCalledWith('p1', 'allow');
    });

    it('is scrolled to its end by a key or a screen reader, whose next press counts', async () => {
        const box = await show({ command: lines(12) });
        key();
        expect(respond).not.toHaveBeenCalled();
        expect(box.scrollTop).toBe(140);
        key();
        expect(respond).toHaveBeenCalledWith('p1', 'allow');
    });

    it('stays where it is for a click before the buttons work, which says to read first', async () => {
        const box = await show({ command: lines(12) }, 'run_shell_command', async () => {});
        mouse();
        expect(box.scrollTop).toBe(0);
        expect(button('Allow once')).toHaveClass('is-pressed');
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Read it first.');
        await wait();
        expect(respond).not.toHaveBeenCalled();
    });

    it('can always be reached by pressing Allow, however tall its last line', async () => {
        await show({ command: lines(6, 'long last') });
        let presses = 0;
        while (!respond.mock.calls.length && presses < 30) {
            key();
            presses += 1;
        }
        expect(respond).toHaveBeenCalledWith('p1', 'allow');
        expect(presses).toBeGreaterThan(2);
    });

    it('is reached where the card scrolls as a whole', async () => {
        Object.assign(fit, { scrolls: true });
        boxHeight = 400;
        await show({ command: lines(19) });
        const card = screen.getByRole('alertdialog');
        expect(spokenAllowCounts('p1')).toBe(false);
        key();
        expect(respond).not.toHaveBeenCalled();
        expect(card.scrollTop).toBeGreaterThan(0);
        expect(screen.getByTestId('perm-scroll-down')).not.toHaveClass('is-needed');
        key();
        expect(respond).toHaveBeenCalledWith('p1', 'allow');
    });

    it('takes a Deny at any time', async () => {
        await show({ command: lines(12) });
        mouse('Deny');
        expect(respond).toHaveBeenCalledWith('p1', 'deny');
    });

    it('that shows whole waits for nothing more', async () => {
        await show({ command: lines(3) });
        mouse();
        expect(respond).toHaveBeenCalledWith('p1', 'allow');
    });
});

describe('a longer command', () => {
    it('waits for nothing at its end', async () => {
        await show({ command: lines(SHORT_RUN_LINES + 1) });
        mouse();
        expect(respond).toHaveBeenCalledWith('p1', 'allow');
    });

    it.each([[SHORT_RUN_LINES, true], [SHORT_RUN_LINES + 1, false]])('is one of more than %i lines: %s', (count, short) => {
        expect(isShortRun(lines(count))).toBe(short);
        expect(isShortRun(`\n${lines(count)}\n\n`)).toBe(short);
        expect(isShortRun(`  \n\t\n\n${lines(count)}\n  \n\n \t\n`)).toBe(short);
    });

    it('counts blank lines between its lines, and none of a text that is all blank', () => {
        expect(isShortRun(`a${'\n'.repeat(SHORT_RUN_LINES)}b`)).toBe(false);
        expect(isShortRun(' \n'.repeat(SHORT_RUN_LINES + 1))).toBe(true);
    });
});

describe('the line that says to scroll', () => {
    const HINT = 'Scroll down to see it all.';
    it('takes the place of the count under the box, in the warning color, until the end has shown', async () => {
        const box = await show({ command: lines(12) });
        const line = screen.getByTestId('perm-lines-below');
        expect(line).toHaveTextContent(HINT);
        expect(line).toHaveClass('is-needed');
        await scroll(box, 140);
        await scroll(box, 0);
        await wait();
        expect(screen.getByTestId('perm-lines-below')).toHaveTextContent('7 more lines');
        expect(screen.getByTestId('perm-lines-below')).not.toHaveClass('is-needed');
    });

    it('takes the place of the count on a card with more than its room', async () => {
        Object.assign(fit, { more: true });
        await show({ command: lines(12) });
        expect(screen.getByTestId('perm-more-below')).toHaveTextContent(HINT);
        expect(screen.getByTestId('perm-more-below')).toHaveClass('is-needed');
        expect(screen.getByTestId('perm-lines-below')).toHaveClass('is-counted');
    });

    it.each([['under the box', {}, 'perm-lines-below'], ['on a card with more than its room', { more: true }, 'perm-more-below'], ['beside Deny', { short: true }, 'perm-scroll-down']])('points up to what a jump left out of a long last line, %s', async (_, drawn, id) => {
        Object.assign(fit, drawn);
        const box = await show({ command: lines(2, 'long last') });
        expect(screen.getByTestId(id)).toHaveTextContent(HINT);
        await scroll(box, 300);
        expect(screen.getByTestId(id)).toHaveTextContent('Scroll up to see it all.');
        await scroll(box, 0);
        expect(screen.getByTestId(id)).toHaveTextContent(HINT);
    });

    it('is read out when a press on Allow only scrolled, and not when one counts', async () => {
        await show({ command: lines(12) });
        announce.mockClear();
        key();
        expect(announce.mock.calls).toEqual([[HINT]]);
        key();
        expect(respond).toHaveBeenCalledWith('p1', 'allow');
        expect(announce).toHaveBeenCalledTimes(1);
    });

    it('describes each allowing answer to a screen reader until the end has shown, and never Deny', async () => {
        const box = await show({ command: lines(12) });
        expect(button('Allow once')).toHaveAccessibleDescription(HINT);
        expect(button('Deny')).not.toHaveAccessibleDescription();
        await scroll(box, 140);
        await wait();
        expect(button('Allow once')).not.toHaveAccessibleDescription();
    });

    it('is beside Deny in a very short window', async () => {
        Object.assign(fit, { short: true });
        await show({ command: lines(12) });
        expect(screen.getByTestId('perm-scroll-down')).toHaveTextContent(HINT);
        expect(screen.getByTestId('perm-scroll-down')).toHaveClass('is-needed', 'is-shown');
    });
});
