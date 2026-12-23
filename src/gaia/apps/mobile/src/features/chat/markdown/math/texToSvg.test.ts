// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { texToSvg } from './texToSvg';

describe('texToSvg', () => {
    it('draws an inline formula as a standalone SVG in the text color, with a box in ems', () => {
        const drawn = texToSvg('E=mc^2', false);
        expect(drawn).not.toBeNull();
        expect(drawn!.svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[-\d. ]+">/);
        expect(drawn!.svg).toContain('currentColor');
        expect(drawn!.svg).toContain('<path');
        expect(drawn!.svg).not.toContain('<use');
        expect(drawn!.width).toBeGreaterThan(2);
        expect(drawn!.height).toBeGreaterThan(0.5);
        expect(drawn!.depth).toBeGreaterThanOrEqual(0);
    });

    it('draws a display integral, and TeX-font letters MathJax 4 would otherwise load on demand', () => {
        const integral = texToSvg('\\int_0^1 x\\,dx', true);
        expect(integral?.depth).toBeGreaterThan(0.3);
        expect(texToSvg('\\mathbb{R}^n \\times \\mathcal{L} \\to \\mathfrak{g}', false)).not.toBeNull();
    });

    it("loads under React Native's navigator, which has no appVersion or userAgent, and leaves it as it was", () => {
        const host = ((globalThis as { window?: object }).window ?? globalThis) as object;
        const saved = Object.getOwnPropertyDescriptor(host, 'navigator');
        const reactNative = { product: 'ReactNative' };
        Object.defineProperty(host, 'navigator', { value: reactNative, configurable: true, writable: true });
        try {
            jest.isolateModules(() => {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const fresh = (require('./texToSvg') as typeof import('./texToSvg')).texToSvg;
                expect(fresh('x^2', false)).not.toBeNull();
            });
            expect(reactNative).toEqual({ product: 'ReactNative' });
        } finally {
            if (saved) Object.defineProperty(host, 'navigator', saved);
            else delete (host as { navigator?: unknown }).navigator;
        }
    });

    it('returns null for TeX that does not parse', () => {
        expect(texToSvg('\\frac{1}{', true)).toBeNull();
        expect(texToSvg('\\badmacro{x}', false)).toBeNull();
    });

    // Drawn before the allowlist existed; each uses a part of it (text fallback, frames, dashes, strikes, stretchy glyphs).
    it.each([
        '\\frac{a}{b}+\\sqrt[3]{x}+\\sum_{i=0}^n i',
        '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}',
        '\\begin{array}{|c:c|}\\hline a&b\\\\\\hdashline c&d\\\\\\hline\\end{array}',
        '\\color{red}x+\\textcolor{#0a0}{y}+\\color[rgb]{1,0,0}w+\\colorbox{yellow}{z}+\\fcolorbox{red}{#eee}{w}',
        '\\definecolor{brand}{RGB}{1,2,3}\\color{brand}x',
        '\\cancel{x}+\\bcancel{y}+\\xcancel{z}+\\cancelto{0}{q}',
        '\\underbrace{a+b+c}_{n}+\\widehat{abc}+\\xrightarrow{long}+\\boxed{x}',
        '\\left(\\frac{\\frac{a}{b}}{c}\\right)+\\begin{cases}x&y\\\\z&w\\end{cases}',
        '\\text{日本 é}+\\pmod{5}+\\varliminf x+\\pmb{x}',
        '\\begin{align}a&=b\\\\c&=d\\end{align}',
    ])('still draws %s', (tex) => {
        expect(texToSvg(tex, true)).not.toBeNull();
    });

    describe('a formula from an untrusted answer', () => {
        const URL = 'https://x.invalid/a';

        it.each([
            `\\mmlToken{mglyph}[src="${URL}"]{}`,
            `\\mmlToken{mi}[href="${URL}"]{x}`,
            `\\mmlToken{mi}[style="fill:url(${URL})"]{x}`,
            `\\color{url(${URL})}x`,
            `\\colorbox{url(${URL})}{x}`,
            `\\fcolorbox{url(${URL})}{red}{x}`,
        ])('never draws anything that could load a file: %s', (tex) => {
            expect(texToSvg(tex, true)).toBeNull();
        });

        it.each([
            ['nested braces', '{'.repeat(600) + 'x' + '}'.repeat(600)],
            ['nested roots', '\\sqrt{'.repeat(600) + 'x' + '}'.repeat(600)],
            ['nested fences', '\\left('.repeat(600) + 'x' + '\\right)'.repeat(600)],
            ['doubling macros', '\\pmb{'.repeat(28) + 'x' + '}'.repeat(28)],
            ['a very long formula', 'x'.repeat(20_000)],
            ['a huge rule', '\\rule{9999999em}{9999999em}'],
        ])('falls back to its source for %s, quickly and without logging it', (_name, tex) => {
            const logged = jest.spyOn(console, 'warn').mockImplementation(() => {});
            const start = Date.now();
            expect(texToSvg(tex, true)).toBeNull();
            expect(Date.now() - start).toBeLessThan(2000);
            expect(JSON.stringify(logged.mock.calls)).not.toContain(tex.slice(0, 20));
            logged.mockRestore();
        });

        it('logs that a drawing failed, not the formula', () => {
            const logged = jest.spyOn(console, 'warn').mockImplementation(() => {});
            expect(texToSvg('secretword \\tag{1}', true)).toBeNull();
            expect(logged).toHaveBeenCalledTimes(1);
            expect(JSON.stringify(logged.mock.calls)).not.toContain('secretword');
            logged.mockRestore();
        });

        it("changes no other formula's macros, colors or labels", () => {
            const before = texToSvg('\\alpha + 1', true);
            texToSvg('\\def\\alpha{Q}\\alpha', true);
            texToSvg('\\DeclareMathOperator{\\leaked}{Q}\\leaked', true);
            texToSvg('\\definecolor{leaked}{rgb}{1,0,0}x', true);
            texToSvg('\\label{leaked}x', true);
            // Another key for the same formula, so the cache can't answer for it.
            expect(texToSvg('\\alpha  + 1', true)?.width).toBe(before!.width);
            expect(texToSvg('\\leaked', true)).toBeNull();
            expect(texToSvg('\\color{leaked}x', true)?.svg).not.toContain('#ff0000');
            expect(texToSvg('\\label{leaked}y', true)).not.toBeNull();
        });
    });
});
