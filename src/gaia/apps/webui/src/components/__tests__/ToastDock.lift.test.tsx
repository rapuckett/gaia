// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Where messages go while an approval card is open.

import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InToastDock, liftToasts } from '../ToastDock';
import { TOASTS_PLACED } from '../../utils/approvalCover';
import { afterShown } from '../../utils/toastClock';

const dock = () => document.getElementById('toast-dock')!;
const bottom = () => dock().style.getPropertyValue('--toast-lift');
let top = 300;
const card = () => {
    const el = document.createElement('section');
    el.getBoundingClientRect = () => new DOMRect(40, top, 600, 200);
    document.body.append(el);
    return el;
};
const settled = () => new Promise((done) => setTimeout(done, 0));
const steps: string[] = [];

beforeEach(() => {
    top = 300;
    steps.length = 0;
    document.getElementById('toast-dock')?.removeAttribute('style');
    vi.stubGlobal('innerHeight', 800);
    document.documentElement.style.setProperty('--duration-fast', '120ms');
    Element.prototype.animate = function (keyframes) {
        steps.push(`${JSON.stringify(keyframes)} ${dock().classList.contains('is-lifted') ? 'lifted' : 'home'} ${bottom()}`);
        return { finished: Promise.resolve(), cancel() {} } as unknown as Animation;
    };
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.documentElement.removeAttribute('style');
    delete (Element.prototype as { animate?: unknown }).animate;
});

it('are above it, and at the very top of the window where that is too little room', () => {
    const page = render(<InToastDock><i /></InToastDock>);
    vi.spyOn(dock(), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 44.2));
    const down = liftToasts(card());
    expect(dock()).toHaveClass('is-lifted');
    expect(bottom()).toBe('508px');
    top = 45;
    window.dispatchEvent(new Event('resize'));
    expect(bottom()).toBe('755px');
    expect(steps, 'nothing to fade').toEqual([]);
    down();
    page.unmount();
});

it('fade out, and in at the new place, as the card opens, moves far and closes', async () => {
    const page = render(<InToastDock><div className="toast">Restored</div></InToastDock>);
    const down = liftToasts(card());
    expect(dock(), 'still at its old place while it fades').not.toHaveClass('is-lifted');
    await settled();
    expect(steps).toEqual(['[{},{"opacity":0}] home ', '[{"opacity":0},{}] lifted 508px']);
    top = 310;
    const placed = vi.fn();
    window.addEventListener(TOASTS_PLACED, placed);
    window.dispatchEvent(new Event('resize'));
    expect(bottom(), 'follows a small step').toBe('498px');
    expect(placed, 'and says so').toHaveBeenCalledTimes(1);
    window.removeEventListener(TOASTS_PLACED, placed);
    expect(steps).toHaveLength(2);
    top = 100;
    window.dispatchEvent(new Event('resize'));
    expect(bottom()).toBe('498px');
    await settled();
    expect(steps.slice(2)).toEqual(['[{},{"opacity":0}] lifted 498px', '[{"opacity":0},{}] lifted 708px']);
    down();
    await settled();
    expect(dock()).not.toHaveClass('is-lifted', 'is-moving');
    expect(steps).toHaveLength(6);
    page.unmount();
});

it('stay above the next card when one follows at once', async () => {
    const page = render(<InToastDock><div className="toast">Restored</div></InToastDock>);
    const down = liftToasts(card());
    await settled();
    steps.length = 0;
    down();
    const next = liftToasts(card());
    await settled();
    expect(dock()).toHaveClass('is-lifted');
    expect(steps).toEqual([]);
    next();
    await settled();
    page.unmount();
});

describe('with room above the card for one of them', () => {
    const shown = () => [...dock().querySelectorAll('.toast, .undo-toast')].filter((el) => !el.hasAttribute('data-waiting')).map((el) => el.textContent);
    /** The change is seen, one fades out and the next is in its place. */
    const turned = async () => { for (let i = 0; i < 3; i++) await settled(); };
    const Messages = ({ which }: { which: string[] }) => (
        <>
            {which.includes('old') && <InToastDock><div className="toast">old</div></InToastDock>}
            {which.includes('error') && <InToastDock><div className="toast toast-dismissible">error<button type="button" /></div></InToastDock>}
            {which.includes('new') && <InToastDock><div className="toast">new</div></InToastDock>}
            {which.includes('undo') && <InToastDock><div className="undo-region"><div className="undo-toast">undo<button type="button" /></div></div></InToastDock>}
        </>
    );
    let height: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        top = 60;
        height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44);
    });

    it('shows the newest, and the one before it once that goes', async () => {
        const page = render(<Messages which={['error']} />);
        const down = liftToasts(card());
        await turned();
        page.rerender(<Messages which={['error', 'new']} />);
        await Promise.resolve();
        expect(shown(), 'the new one waits for the fade').toEqual(['error']);
        await turned();
        expect(shown()).toEqual(['new']);
        expect(dock()).toHaveClass('is-one');
        expect(dock().querySelector('button'), 'out of the tab order').toHaveAttribute('tabindex', '-1');
        page.rerender(<Messages which={['error']} />);
        await turned();
        expect(shown()).toEqual(['error']);
        expect(dock()).not.toHaveClass('is-one');
        expect(dock().querySelector('button')).not.toHaveAttribute('tabindex');
        down();
        await turned();
        page.unmount();
    });

    it('keeps the Undo bar, and one with the focus, while a newer one waits', async () => {
        const page = render(<Messages which={['old', 'undo']} />);
        const down = liftToasts(card());
        await turned();
        expect(shown()).toEqual(['undo']);
        page.rerender(<Messages which={['old', 'undo', 'new']} />);
        await turned();
        expect(shown()).toEqual(['undo']);
        page.rerender(<Messages which={['old', 'new']} />);
        await turned();
        expect(shown()).toEqual(['new']);
        page.rerender(<Messages which={['error']} />);
        await turned();
        dock().querySelector('button')!.focus();
        page.rerender(<Messages which={['error', 'new']} />);
        await turned();
        expect(shown()).toEqual(['error']);
        down();
        await turned();
        page.unmount();
    });

    it('shows every one again once the card is answered, and all of them where all fit', async () => {
        const page = render(<Messages which={['old', 'new']} />);
        const down = liftToasts(card());
        await turned();
        expect(shown()).toEqual(['new']);
        down();
        await turned();
        expect(shown()).toEqual(['old', 'new']);
        top = 96;
        const next = liftToasts(card());
        await turned();
        expect(shown()).toEqual(['old', 'new']);
        next();
        await turned();
        page.unmount();
        height.mockRestore();
    });

    it("stops a message's clock while it waits", async () => {
        vi.useFakeTimers();
        const el = document.createElement('div');
        const done = vi.fn();
        const says = (waiting: boolean) => { el.toggleAttribute('data-waiting', waiting); window.dispatchEvent(new Event(TOASTS_PLACED)); };
        afterShown(() => el, 4000, done);
        vi.advanceTimersByTime(1000);
        says(true);
        vi.advanceTimersByTime(60_000);
        says(false);
        vi.advanceTimersByTime(2999);
        expect(done).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(done).toHaveBeenCalledTimes(1);
        const cancel = afterShown(() => el, 10, done);
        cancel();
        says(true);
        says(false);
        vi.advanceTimersByTime(100);
        expect(done).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
    });
});
