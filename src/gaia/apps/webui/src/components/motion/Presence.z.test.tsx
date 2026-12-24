// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Presence } from './Presence';

describe('Presence z', () => {
    it('hands the dialog its own z-index to the wrapper, and adds nothing without one', () => {
        const { container, rerender } = render(<Presence show z={1000}><span>a</span></Presence>);
        const wrap = container.querySelector('.presence') as HTMLElement;
        expect(wrap).toHaveClass('presence--z');
        expect(wrap.style.getPropertyValue('--presence-z')).toBe('1000');
        rerender(<Presence show><span>a</span></Presence>);
        const plain = container.querySelector('.presence') as HTMLElement;
        expect(plain).not.toHaveClass('presence--z');
        expect(plain.style.getPropertyValue('--presence-z')).toBe('');
    });
});
