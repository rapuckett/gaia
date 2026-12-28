// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IdRuns, widerThanLine } from '../components/IdRuns';
import { markLtr } from '../components/MarkedText';

const NAME = 'scan-of-the-quarterly-board-report-final-version-2.pdf';
const marked = `Images: ${markLtr(NAME)}, and more.`;

/** jsdom has no layout: the block is `room` wide and any nowrap clone is `natural` wide. */
function layout(room: number, natural: number) {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(room);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const w = (this as HTMLElement).style.whiteSpace === 'nowrap' ? natural : 0;
        return { width: w } as DOMRect;
    });
}

describe('IdRuns', () => {
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    it('keeps a name that fits atomic', () => {
        layout(300, 200);
        const { container } = render(<div><IdRuns text={marked} /></div>);
        expect(container.querySelector('.id-unit')!.classList.contains('id-flow')).toBe(false);
    });

    it('flows a name wider than its line, then atomizes it again when the line grows', () => {
        let resize: () => void = () => {};
        vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { resize = cb; } observe() {} disconnect() {} });
        layout(100, 400);
        const { container } = render(<div><IdRuns text={marked} /></div>);
        const unit = () => container.querySelector('.id-unit')!;
        expect(unit().classList.contains('id-flow')).toBe(true);
        vi.restoreAllMocks();
        layout(500, 400);
        act(() => resize());
        expect(unit().classList.contains('id-flow')).toBe(false);
    });

    it('measures again when a web font arrives, which changes the name but not its line', () => {
        const fonts = new EventTarget();
        Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
        try {
            layout(300, 280);
            const { container } = render(<div><IdRuns text={marked} /></div>);
            const unit = () => container.querySelector('.id-unit')!;
            expect(unit().classList.contains('id-flow')).toBe(false);
            vi.restoreAllMocks();
            layout(300, 320);
            act(() => { fonts.dispatchEvent(new Event('loadingdone')); });
            expect(unit().classList.contains('id-flow')).toBe(true);
        } finally {
            delete (document as { fonts?: unknown }).fonts;
        }
    });

    it('keeps a name atomic inside a line-clamped or no-wrap label', () => {
        layout(100, 400);
        for (const style of ['-webkit-line-clamp: 3', 'white-space: nowrap']) {
            const { container, unmount } = render(<div><IdRuns text={marked} /></div>);
            const box = container.firstElementChild as HTMLElement;
            vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => (el === box
                ? { display: 'block', whiteSpace: style.includes('nowrap') ? 'nowrap' : 'normal', webkitLineClamp: style.includes('clamp') ? '3' : 'none', paddingLeft: '0', paddingRight: '0' }
                : { display: 'inline', whiteSpace: 'normal', webkitLineClamp: 'none', paddingLeft: '0', paddingRight: '0' }) as unknown as CSSStyleDeclaration);
            expect(widerThanLine(container.querySelector('.id-unit') as HTMLElement), style).toBe(false);
            vi.restoreAllMocks();
            layout(100, 400);
            unmount();
        }
    });

    it('keeps a file extension whole but leaves model ids alone', () => {
        layout(500, 100);
        const ext = (id: string) => render(<div><IdRuns text={`See ${markLtr(id)}.`} /></div>).container.querySelector('.id-ext')?.textContent;
        expect(ext(NAME)).toBe('.pdf');
        expect(ext('Qwen3.6')).toBeUndefined();
        expect(ext('glm-5p2')).toBeUndefined();
    });
});
