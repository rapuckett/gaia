// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Where messages go while an approval card is open.

import { render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { InToastDock, liftToasts } from '../ToastDock';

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
    window.dispatchEvent(new Event('resize'));
    expect(bottom(), 'follows a small step').toBe('498px');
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
