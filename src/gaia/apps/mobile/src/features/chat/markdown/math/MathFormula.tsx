// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { PhrasingContent } from 'mdast';
import { Component, type ReactNode } from 'react';
import { Platform, View, type ViewStyle } from 'react-native';

import { dirProp } from '@/platform/dirProp';
import { ScrollFade } from '@/ui';

import { CodeBlock } from '../CodeBlock';
import type { DrawnFormula } from './texToSvg';
import type { MathModule } from './mathRenderer';

/** What a formula needs from the answer around it. */
export interface MathContext {
    /** Null for an answer without formulas. */
    renderer: MathModule | null;
    /** The formula's em, in points: the prose size at the person's text size. */
    size: number;
    color: string;
    /** The answer column's width, 0 before it is measured. */
    columnWidth: number;
    /** The prose line a formula sits in, in points at the person's text size. */
    line: { fontSize: number; height: number };
}

// The desktop draws formulas at 1.05em of the prose.
export const MATH_SCALE = 1.05;

// Inter's ascent and descent, in ems: where a line of prose has room above and below its baseline.
const PROSE_ASCENT = 0.969;
const PROSE_DESCENT = 0.241;
const PROSE_FONT_LINE = PROSE_ASCENT + PROSE_DESCENT;
// A formula needing more than this many prose lines would space its whole paragraph out, so it gets a line of its own.
const MAX_LINE_GROWTH = 1.5;

function rendererOf(math: MathContext): MathModule {
    if (!math.renderer) throw new Error('A formula was rendered without the formula renderer: Markdown loads it when the tree has math.');
    return math.renderer;
}

/** The drawn formula, or null when it doesn't parse or can't be drawn safely. */
export function drawFormula(math: MathContext, tex: string, display: boolean): DrawnFormula | null {
    return rendererOf(math).texToSvg(tex, display);
}

/** A drawing that throws shows the formula's source; a changed formula, as while streaming, is drawn again. */
class FormulaBoundary extends Component<{ tex: string; fallback: ReactNode; children: ReactNode }, { tex: string; failed: boolean }> {
    state = { tex: this.props.tex, failed: false };

    static getDerivedStateFromProps({ tex }: { tex: string }, state: { tex: string }) {
        return tex === state.tex ? null : { tex, failed: false };
    }

    static getDerivedStateFromError() {
        return { failed: true };
    }

    render(): ReactNode {
        return this.state.failed ? this.props.fallback : this.props.children;
    }
}

interface DrawingProps {
    formula: DrawnFormula;
    tex: string;
    math: MathContext;
}

/** An inline formula, drawn in its line. */
export function FormulaDrawing({ fallback, ...drawing }: DrawingProps & { fallback: ReactNode }) {
    return (
        <FormulaBoundary tex={drawing.tex} fallback={fallback}>
            <FormulaBox {...drawing} inline />
        </FormulaBoundary>
    );
}

// SvgXml otherwise draws nothing for SVG it can't parse.
const rethrow = (error: Error) => {
    throw error;
};

/** A drawn formula, read out as its TeX source; inline, its baseline sits on the text's. */
function FormulaBox({ formula, tex, math, inline }: DrawingProps & { inline: boolean }) {
    const { SvgXml } = rendererOf(math);
    const width = formula.width * math.size;
    const height = (formula.height + formula.depth) * math.size;
    const depth = formula.depth * math.size;
    return (
        <View accessible accessibilityRole="text" accessibilityLabel={tex} testID={inline ? 'math-inline' : 'math-display'} style={{ width, height, ...(inline ? inlinePlacement(depth, math.line) : null) }}>
            <SvgXml xml={formula.svg} width={width} height={height} color={math.color} onError={rethrow} />
        </View>
    );
}

/**
 * Moves an inline formula so its baseline sits on the text's. Web lowers the box in the line. Native lays the box's
 * bottom on the baseline, so it moves down by the depth after layout; iOS also centers the text in a line taller than
 * the font by raising it, but leaves the box on the unraised baseline, so the box moves up by that much too.
 */
function inlinePlacement(depth: number, line: MathContext['line']): ViewStyle | null {
    if (Platform.OS === 'web') return depth > 0 ? ({ verticalAlign: -depth } as unknown as ViewStyle) : null;
    const lift = Platform.OS === 'ios' ? Math.max(0, (line.height - PROSE_FONT_LINE * line.fontSize) / 2) : 0;
    const drop = depth - lift;
    return drop === 0 ? null : { transform: [{ translateY: drop }] };
}

/** Content wider than the answer scrolls sideways on its own, with the shared fades at the edges while more is hidden. */
function FormulaScroller({ children, center, testID }: { children: ReactNode; center: boolean; testID: string }) {
    return (
        <View style={{ direction: 'ltr' }} {...dirProp('ltr')}>
            <ScrollFade
                // VoiceOver reads a scroll bar out as part of the answer.
                showsHorizontalScrollIndicator={false}
                showsVerticalScrollIndicator={false}
                nestedScrollEnabled
                contentContainerStyle={center ? { flexGrow: 1, justifyContent: 'center' } : undefined}
                testID={testID}
            >
                {children}
            </ScrollFade>
        </View>
    );
}

/** A display formula, or an inline one wider than the column, on its own line; a display formula that can't be drawn shows as a code block. */
export function BlockFormula({ tex, math, display, streaming = false }: { tex: string; math: MathContext; display: boolean; streaming?: boolean }) {
    const formula = drawFormula(math, tex, display);
    const source = <CodeBlock lang="tex" code={tex} streaming={streaming} />;
    if (!formula) return source;
    return (
        <FormulaBoundary tex={tex} fallback={source}>
            <FormulaScroller center={display} testID={display ? 'math-display-scroll' : 'math-own-line-scroll'}>
                <FormulaBox formula={formula} tex={tex} math={math} inline={false} />
            </FormulaScroller>
        </FormulaBoundary>
    );
}

export type ParagraphRun = { kind: 'text'; nodes: PhrasingContent[] } | { kind: 'formula'; tex: string };

/** The line height, in points, a formula needs so it stays inside its line with the text centered in it. */
function lineNeeded(formula: DrawnFormula, math: MathContext): number {
    const ascent = PROSE_ASCENT * math.line.fontSize;
    const descent = PROSE_DESCENT * math.line.fontSize;
    const above = formula.height * math.size - ascent;
    const below = formula.depth * math.size - descent;
    return ascent + descent + 2 * Math.max(above, below, 0);
}

/**
 * A paragraph split around the inline formulas that get lines of their own: those wider than the column, which can't
 * wrap, and on native those too tall for the line, since native text has one line height for the whole paragraph.
 */
export function splitOwnLineFormulas(nodes: PhrasingContent[], math: MathContext): ParagraphRun[] {
    if (!math.renderer) return [{ kind: 'text', nodes }];
    const runs: ParagraphRun[] = [];
    let current: PhrasingContent[] = [];
    const flush = () => {
        if (current.some((n) => n.type !== 'text' || n.value.trim() !== '')) runs.push({ kind: 'text', nodes: current });
        current = [];
    };
    const ownLine = (formula: DrawnFormula) =>
        (math.columnWidth > 0 && formula.width * math.size > math.columnWidth) ||
        (Platform.OS !== 'web' && lineNeeded(formula, math) > MAX_LINE_GROWTH * math.line.height);
    for (const node of nodes) {
        const formula = node.type === 'inlineMath' ? drawFormula(math, node.value, false) : null;
        if (node.type === 'inlineMath' && formula && ownLine(formula)) {
            flush();
            runs.push({ kind: 'formula', tex: node.value });
        } else {
            current.push(node);
        }
    }
    flush();
    return runs;
}

/**
 * The line height, in points, a native paragraph needs so its inline formulas stay inside their lines, or null when
 * the prose line already holds them. Native text has one line height per paragraph, so every line grows.
 */
export function lineHeightForFormulas(nodes: PhrasingContent[], math: MathContext): number | null {
    if (Platform.OS === 'web' || !math.renderer) return null;
    let need = math.line.height;
    const visit = (list: PhrasingContent[]) => {
        for (const node of list) {
            if (node.type === 'inlineMath') {
                const formula = drawFormula(math, node.value, false);
                if (formula) need = Math.max(need, lineNeeded(formula, math));
            } else if ('children' in node) {
                visit(node.children as PhrasingContent[]);
            }
        }
    };
    visit(nodes);
    return need > math.line.height ? Math.ceil(need) : null;
}
