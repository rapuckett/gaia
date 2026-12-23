// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { isDrawableFormula, renderFormula } from '../formula';
import { MAX_NESTING, MAX_TEX_LENGTH } from '../formulaLimits';

const nested = (depth: number) => `${'{'.repeat(depth)}x${'}'.repeat(depth)}`;

describe('renderFormula', () => {
    it('refuses a formula nested 5,000 deep', () => {
        expect(renderFormula(nested(5000), true)).toBeNull();
    });

    it('draws a formula just inside both caps', () => {
        const atDepth = nested(MAX_NESTING);
        const tex = atDepth + ' '.repeat(MAX_TEX_LENGTH - atDepth.length);
        expect(tex).toHaveLength(MAX_TEX_LENGTH);
        expect(renderFormula(tex, true)).toContain('<math');
    });

    it('refuses one past either cap', () => {
        expect(isDrawableFormula(nested(MAX_NESTING + 1))).toBe(false);
        expect(isDrawableFormula('x'.repeat(MAX_TEX_LENGTH + 1))).toBe(false);
    });

    it('counts \\left and \\begin as nesting, and not escaped braces', () => {
        expect(isDrawableFormula('\\left('.repeat(MAX_NESTING + 1) + 'x' + '\\right)'.repeat(MAX_NESTING + 1))).toBe(false);
        expect(isDrawableFormula('\\{'.repeat(MAX_NESTING + 1))).toBe(true);
    });

    it.each(['\\def\\a{b}\\a', '\\gdef\\a{b}', '\\edef\\a{b}', '\\let\\a=b', '\\newcommand{\\a}{b}\\a', '\\renewcommand{\\frac}{b}', '\\global\\def\\a{b}'])(
        'refuses %s, which defines a macro',
        (tex) => {
            expect(renderFormula(tex, false)).toBeNull();
        },
    );

    it('still shows a formula that only fails to parse as the renderer\'s error', () => {
        expect(renderFormula('\\frac{1}{', true)).toContain('temml-error');
    });
});
