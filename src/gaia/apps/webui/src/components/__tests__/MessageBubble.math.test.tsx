// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * Formulas in an answer are drawn, not shown as LaTeX source (#7359), while
 * dollar amounts and code stay exactly as written.
 */

import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import temml from 'temml';
import { MessageBubble } from '../MessageBubble';
import { normalizeMathDelimiters } from '../../utils/mathDelimiters';
import type { Message } from '../../types';
import { MAX_NESTING, MAX_TEX_LENGTH } from '../../utils/formulaLimits';

vi.mock('../../services/api');

function renderAnswer(content: string) {
    const message: Message = { id: 1, session_id: 's', role: 'assistant', content, created_at: '', rag_sources: null };
    return render(<MessageBubble message={message} />);
}

const formulas = (c: HTMLElement) => Array.from(c.querySelectorAll('.md-math'));

describe('maths in an answer', () => {
    it('draws a display formula and an inline one', () => {
        const { container } = renderAnswer(
            'The ratio is\n\n$$R = \\frac{C_{\\text{row}}}{C_{\\text{col}}} \\approx \\frac{W}{w}$$\n\nso $R \\approx 12.5$ here.',
        );
        const shown = formulas(container);
        expect(shown).toHaveLength(2);
        expect(shown[0].classList.contains('md-math-display')).toBe(true);
        expect(shown[0].querySelector('math mfrac')).not.toBeNull();
        expect(shown[1].querySelector('math')).not.toBeNull();
        expect(container.textContent).not.toContain('\\frac');
        expect(container.textContent).not.toContain('$');
    });

    it('reads \\( \\) and \\[ \\] too', () => {
        const { container } = renderAnswer('Inline \\(x^2\\) and\n\n\\[\ny = mx + b\n\\]');
        expect(formulas(container)).toHaveLength(2);
    });

    it('leaves money alone', () => {
        const { container } = renderAnswer('It costs $5 and $10, or $3.50 each.');
        expect(formulas(container)).toHaveLength(0);
        expect(container.textContent).toContain('It costs $5 and $10, or $3.50 each.');
    });

    it('keeps an amount beside Arabic as written, in a left-to-right island', () => {
        const { container } = renderAnswer('السعر $5 و 10$ لا يتغير، حيث $n$ هو الطول.');
        expect(Array.from(container.querySelectorAll('bdi[dir="ltr"]')).map((b) => b.textContent)).toEqual(['$5', '10$']);
        expect(formulas(container)).toHaveLength(1);
        expect(container.textContent).toContain('السعر $5 و 10$ لا يتغير');
    });

    it('adds no island to an English price', () => {
        const { container } = renderAnswer('It costs $5 and 10$.');
        expect(container.querySelector('bdi')).toBeNull();
    });

    it('draws a one-letter variable but not the price beside it', () => {
        const { container } = renderAnswer('It costs $5, where $n$ is the sequence length.');
        expect(formulas(container)).toHaveLength(1);
        expect(container.textContent).toContain('It costs $5, where');
        expect(container.textContent).not.toContain('$n$');
    });

    it('leaves code alone', () => {
        const { container } = renderAnswer('Run `echo $HOME_{x}$` then\n\n```sh\nprice=$((a^b))\necho \\(x\\)\n```');
        expect(formulas(container)).toHaveLength(0);
        expect(container.querySelector('.code-block code')?.textContent).toBe('price=$((a^b))\necho \\(x\\)');
    });

    it('shows a formula that does not parse as its source, not nothing', () => {
        const { container } = renderAnswer('Broken: $$\\frac{1}{$$');
        expect(formulas(container)).toHaveLength(1);
        expect(container.textContent).toContain('\\frac{1}{');
    });

    it('draws two formulas written on one line as two', () => {
        const { container } = renderAnswer('$$a^2$$ and $$b^2$$');
        const shown = formulas(container);
        expect(shown).toHaveLength(2);
        expect(container.textContent).not.toContain('$$');
    });

    it('keeps a formula under a numbered step inside the list', () => {
        const { container } = renderAnswer('1. Compute:\n   $$x^2$$\n2. Next');
        expect(container.querySelectorAll('ol')).toHaveLength(1);
        expect(container.querySelectorAll('ol > li')).toHaveLength(2);
        expect(container.querySelector('ol > li .md-math')).not.toBeNull();
    });
});

describe('a formula that cannot be drawn', () => {
    it('shows a very long one as its source, and the rest of the answer', () => {
        const tex = 'x+'.repeat(50_000) + 'x';
        const { container } = renderAnswer(`Before\n\n$$\n${tex}\n$$\n\nAfter the formula.`);
        expect(formulas(container)).toHaveLength(0);
        expect(container.querySelector('.code-block code')?.textContent).toBe(tex);
        expect(container.textContent).toContain('After the formula.');
    });

    it('still draws one just inside both caps', () => {
        const atDepth = `${'{'.repeat(MAX_NESTING)}x${'}'.repeat(MAX_NESTING)}`;
        const tex = atDepth + '+y'.repeat((MAX_TEX_LENGTH - atDepth.length) >> 1);
        expect(tex.length).toBeLessThanOrEqual(MAX_TEX_LENGTH);
        const { container } = renderAnswer(`Before\n\n$$\n${tex}\n$$\n\nAfter.`);
        expect(formulas(container)).toHaveLength(1);
        expect(formulas(container)[0].querySelector('math')).not.toBeNull();
    });

    it('keeps the rest of the answer when one does not parse', () => {
        const { container } = renderAnswer('Before $$\\frac{1}{$$ and $$a^2$$.\n\nAfter the formula.');
        expect(container.textContent).toContain('Before');
        expect(container.textContent).toContain('After the formula.');
        expect(formulas(container)[1].querySelector('math')).not.toBeNull();
    });

    it('shows its source when drawing it throws, and keeps the rest of the answer', () => {
        const real = Element.prototype.closest;
        const spy = vi.spyOn(Element.prototype, 'closest').mockImplementation(function (this: Element, selector: string) {
            if (this.classList.contains('md-math') && this.textContent?.includes('boom')) throw new TypeError('layout failed');
            return real.call(this, selector);
        });
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const { container } = renderAnswer('First $b^{boom}$ then $a^2$.\n\nThe end.');
            expect(container.querySelector('code.md-math-source')?.textContent).toBe('b^{boom}');
            expect(formulas(container)).toHaveLength(1);
            expect(container.textContent).toContain('The end.');
        } finally {
            spy.mockRestore();
            quiet.mockRestore();
        }
    });

    it('shows one nested 5,000 deep as its source, and the rest of the answer', () => {
        const tex = `${'{'.repeat(5000)}x${'}'.repeat(5000)}`;
        const { container } = renderAnswer(`Before\n\n$$\n${tex}\n$$\n\nAfter the formula.`);
        expect(formulas(container)).toHaveLength(0);
        expect(container.querySelector('.code-block code')?.textContent).toBe(tex);
        expect(container.textContent).toContain('After the formula.');
    });

    it('shows an inline one that defines a macro as code', () => {
        const { container } = renderAnswer('Here $$\\def\\a{b}\\a$$ and more.');
        expect(formulas(container)).toHaveLength(0);
        expect(container.querySelector('code.md-math-source')?.textContent).toBe('\\def\\a{b}\\a');
        expect(container.textContent).toContain('and more.');
    });

    it('shows its source when the renderer throws, and draws the others', () => {
        const real = temml.renderToString;
        const spy = vi.spyOn(temml, 'renderToString').mockImplementation((tex, options) => {
            if (tex === 'boom^2') throw new RangeError('Maximum call stack size exceeded');
            return real(tex, options);
        });
        try {
            const { container } = renderAnswer('First $$boom^2$$ then $$a^2$$.\n\nThe end.');
            expect(container.querySelector('code.md-math-source')?.textContent).toBe('boom^2');
            expect(formulas(container)).toHaveLength(1);
            expect(container.textContent).toContain('The end.');
        } finally {
            spy.mockRestore();
        }
    });
});

describe('normalizeMathDelimiters', () => {
    it.each([
        ['$x$ alone', '$$x$$ alone'],
        ['where $n$ is the length', 'where $$n$$ is the length'],
        ['$5 and $x$', '$5 and $$x$$'],
        ['costs $a', 'costs $a'],
        ['$A$ and $B$', '$$A$$ and $$B$$'],
        ['$5$ stays', '$5$ stays'],
        ['السعر 5$ لا يتغير', 'السعر 5$ لا يتغير'],
        ['السعر $5 و $10', 'السعر $5 و $10'],
        ['costs 5$ or 10$', 'costs 5$ or 10$'],
        ['$ab$ stays', '$ab$ stays'],
        ['so $a_1 + b$ holds', 'so $$a_1 + b$$ holds'],
        ['escaped \\$x^2$ stays', 'escaped \\$x^2$ stays'],
        ['\\[E = mc^2\\]', '$$\nE = mc^2\n$$'],
        ['   $$x^2$$', '   $$\n   x^2\n   $$'],
        ['   \\[', '   $$'],
        ['$$a$$ and $$b$$', '$$a$$ and $$b$$'],
        ['\\[a\\] and \\[b\\]', '$$a$$ and $$b$$'],
    ])('%s', (input, output) => {
        expect(normalizeMathDelimiters(input)).toBe(output);
    });
});
