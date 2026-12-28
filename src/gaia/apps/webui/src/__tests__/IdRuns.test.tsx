// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IdRuns } from '../components/IdRuns';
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
});
