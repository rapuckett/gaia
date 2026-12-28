// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { openPcFile } from '@/features/files/openPcFile';
import { ThemeProvider } from '@/ui';

import { Markdown } from './Markdown';

let mockRendererLoads = 0;
// Drawings of these formulas throw.
let mockBroken: string[] = [];
// Drawings of these formulas are SVG that doesn't parse.
let mockUnparsable: string[] = [];
jest.mock('./math/renderer', () => {
    mockRendererLoads += 1;
    const actual = jest.requireActual('./math/renderer');
    const SvgXml = (props: { xml: string }) => {
        if (mockBroken.some((tex) => [false, true].some((display) => actual.texToSvg(tex, display)?.svg === props.xml))) throw new Error('drawing failed');
        return <actual.SvgXml {...props} />;
    };
    const texToSvg = (tex: string, display: boolean) => {
        const drawn = actual.texToSvg(tex, display);
        return mockUnparsable.includes(tex) ? { ...drawn, svg: '<svg><g></svg>' } : drawn;
    };
    return { ...actual, SvgXml, texToSvg };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('@/features/files/openPcFile', () => ({ ...jest.requireActual('@/features/files/openPcFile'), openPcFile: jest.fn() }));

const show = (text: string) =>
    render(
        <ThemeProvider>
            <Markdown text={text} />
        </ThemeProvider>,
    );

const PROSE_LINE = 26;

describe('formulas in an answer', () => {
    // First, so nothing earlier in this file has loaded the renderer.
    it('loads the formula renderer only for an answer with a formula', async () => {
        await show('Here is what I found.\n\n- It copied **12** files\n- `$HOME` was set');
        expect(mockRendererLoads).toBe(0);
        await show('So $E=mc^2$.');
        await screen.findByTestId('math-inline');
        expect(mockRendererLoads).toBe(1);
    });

    it('leaves money as text', async () => {
        await show('It costs $5 and $10, or $3.50 each.');
        expect(screen.getByText('It costs $5 and $10, or $3.50 each.')).toBeTruthy();
        expect(screen.queryByTestId('math-inline')).toBeNull();
    });

    it('draws an inline formula in the line, read out as its TeX and never as an image', async () => {
        await show('Energy is $E=mc^2$ here.');
        const formula = await screen.findByTestId('math-inline');
        expect(formula.props.accessibilityLabel).toBe('E=mc^2');
        expect(formula.props.accessibilityRole).toBe('text');
        expect(screen.queryAllByRole('image')).toHaveLength(0);
        expect(screen.getByText(/Energy is/)).toBeTruthy();
        expect(screen.queryByText(/\$/)).toBeNull();
    });

    it('draws a display formula as its own block, labeled with its TeX', async () => {
        await show('The area:\n\n$$\\int_0^1 x\\,dx$$\n\nis one half.');
        const formula = await screen.findByTestId('math-display');
        expect(formula.props.accessibilityLabel).toBe('\\int_0^1 x\\,dx');
        expect(formula.props.accessibilityRole).toBe('text');
        expect(screen.queryByText(/\\int/)).toBeNull();
        // A scroll bar would be read out with the formula.
        const scroller = screen.getByTestId('math-display-scroll');
        expect(scroller.props.showsVerticalScrollIndicator).toBe(false);
        expect(scroller.props.showsHorizontalScrollIndicator).toBe(false);
    });

    it('reads a paragraph with formulas as its text, each formula as its TeX in place', async () => {
        await show('With 50 columns and 4 read, $R \\approx 12.5$, so it costs $5. Then $E=mc^2$ ends it.\n\nNo formula here.');
        await screen.findAllByTestId('math-inline');
        expect(screen.getByText(/With 50 columns/).props.accessibilityLabel).toBe('With 50 columns and 4 read, R \\approx 12.5, so it costs $5. Then E=mc^2 ends it.');
        expect(screen.getByText('No formula here.').props.accessibilityLabel).toBeUndefined();
    });

    it('reads a paragraph with a formula and a link as one element, with the link as an action', async () => {
        await show('See [the guide](https://example.com) for $E=mc^2$.');
        await screen.findByTestId('math-inline');
        const paragraph = screen.getByLabelText('See the guide for E=mc^2.');
        expect(paragraph.props.accessible).toBe(true);
        expect(paragraph.props.accessibilityActions).toEqual([{ name: 'link0', label: 'Open link: the guide' }]);
        await act(async () => fireEvent(paragraph, 'accessibilityAction', { nativeEvent: { actionName: 'link0' } }));
        expect(openPcFile).toHaveBeenCalledWith('https://example.com', null);
    });

    it('leaves a paragraph with a link and no formula as it was, the link its own element', async () => {
        await show('Read [the notes](https://example.org) first.');
        expect(screen.getByText(/Read/).props.accessibilityLabel).toBeUndefined();
        expect(screen.getByRole('link')).toBeTruthy();
        expect(screen.queryByLabelText(/the notes/)).toBeNull();
    });

    it('shows a formula that does not parse as code: a code span inline, a code block on its own line', async () => {
        await show('Broken:\n\n$$\\frac{1}{$$\n\nand $\\badmacro{x}$ too.');
        expect(screen.getByText('\\frac{1}{')).toBeTruthy();
        expect(screen.getByText(/\\badmacro\{x\}/)).toBeTruthy();
        expect(screen.queryByTestId('math-display')).toBeNull();
        expect(screen.queryByTestId('math-inline')).toBeNull();
    });

    it('fades a wide formula at the edge where more is hidden, and at the start once scrolled', async () => {
        await show('Term by term:\n\n$$e^x = 1 + x + \\frac{x^2}{2!} + \\frac{x^3}{3!} + \\frac{x^4}{4!} + \\frac{x^5}{5!} + \\frac{x^6}{6!}$$');
        const scroller = await screen.findByTestId('math-display-scroll');
        expect(scroller.props.horizontal).toBe(true);
        expect(screen.queryByTestId('math-display-scroll-fade')).toBeNull();
        await act(async () => fireEvent(scroller, 'layout', { nativeEvent: { layout: { width: 358, height: 40 } } }));
        await act(async () => fireEvent(scroller, 'contentSizeChange', 700, 40));
        expect(screen.getByTestId('math-display-scroll-fade')).toBeTruthy();
        expect(screen.queryByTestId('math-display-scroll-fade-start')).toBeNull();
        await act(async () => fireEvent.scroll(scroller, { nativeEvent: { contentOffset: { x: 100, y: 0 } } }));
        expect(screen.getByTestId('math-display-scroll-fade')).toBeTruthy();
        expect(screen.getByTestId('math-display-scroll-fade-start')).toBeTruthy();
        await act(async () => fireEvent.scroll(scroller, { nativeEvent: { contentOffset: { x: 342, y: 0 } } }));
        expect(screen.queryByTestId('math-display-scroll-fade')).toBeNull();
        expect(screen.getByTestId('math-display-scroll-fade-start')).toBeTruthy();
    });

    it('gives a paragraph with a tall inline formula enough line height, and leaves other paragraphs alone', async () => {
        await show('Plain $E=mc^2$ here.\n\nTall $\\frac{\\frac{a}{b}}{\\frac{c}{d}}$ here.');
        const lineHeight = (text: RegExp) => StyleSheet.flatten(screen.getByText(text).props.style).lineHeight as number;
        await screen.findAllByTestId('math-inline');
        expect(lineHeight(/Plain/)).toBe(PROSE_LINE);
        expect(lineHeight(/Tall/)).toBeGreaterThan(PROSE_LINE);
    });

    it('gives an inline formula too tall for a modestly taller line a line of its own', async () => {
        await show('The vector $\\begin{pmatrix} a \\\\ b \\\\ c \\end{pmatrix}$ has three parts.');
        expect(await screen.findByTestId('math-own-line-scroll')).toBeTruthy();
        expect(StyleSheet.flatten(screen.getByText(/The vector/).props.style).lineHeight).toBe(PROSE_LINE);
        expect(screen.getByText(/has three parts/)).toBeTruthy();
    });
});

describe('a formula whose drawing throws', () => {
    // React prints every error a boundary catches.
    let printed: jest.SpyInstance;
    beforeEach(() => {
        printed = jest.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
        printed.mockRestore();
        mockBroken = [];
        mockUnparsable = [];
    });

    const answer = (text: string) => (
        <ThemeProvider>
            <Markdown text={text} />
        </ThemeProvider>
    );

    it('shows its source inline, and the rest of the message stays', async () => {
        mockBroken = ['a^2'];
        await show('Sum $a^2$ and $E=mc^2$ here.\n\nThe end.');
        expect(screen.getByText('\u2066a^2\u2069')).toBeTruthy();
        expect(screen.getAllByTestId('math-inline')).toHaveLength(1);
        expect(screen.getByText(/Sum/)).toBeTruthy();
        expect(screen.getByText('The end.')).toBeTruthy();
    });

    it('shows its source as a code block, and the rest of the message stays', async () => {
        mockBroken = ['a+b'];
        await show('Before.\n\n$$a+b$$\n\nAfter.');
        expect(screen.getByTestId('code-block-scroll')).toBeTruthy();
        expect(screen.getByText('a+b')).toBeTruthy();
        expect(screen.queryByTestId('math-display')).toBeNull();
        expect(screen.queryByTestId('math-display-scroll')).toBeNull();
        expect(screen.getByText('Before.')).toBeTruthy();
        expect(screen.getByText('After.')).toBeTruthy();
    });

    it('shows its source when the drawing does not parse', async () => {
        mockUnparsable = ['a^2'];
        await show('Before.\n\n$$a^2$$\n\nAfter.');
        expect(screen.getByText('a^2')).toBeTruthy();
        expect(screen.queryByTestId('math-display')).toBeNull();
        expect(screen.getByText('After.')).toBeTruthy();
    });

    it.each([
        ['inline', (tex: string) => `So $${tex}$ holds.`, 'math-inline'],
        ['display', (tex: string) => `$$${tex}$$`, 'math-display'],
    ])('draws the %s formula once it changes', async (_kind, text, testID) => {
        mockBroken = ['a^2'];
        const view = await show(text('a^2'));
        expect(screen.queryByTestId(testID)).toBeNull();
        await view.rerender(answer(text('a^2+b^2')));
        expect((await screen.findByTestId(testID)).props.accessibilityLabel).toBe('a^2+b^2');
    });
});
