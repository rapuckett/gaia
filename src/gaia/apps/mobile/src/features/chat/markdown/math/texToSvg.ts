// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// MathJax and its font are large: only mathRenderer loads this module (through renderer.ts), on an answer's first formula.
import { restoreNavigator } from './mathjaxEnv';
import { mathjax } from '@mathjax/src/cjs/mathjax.js';
import { TeX } from '@mathjax/src/cjs/input/tex.js';
import { SVG } from '@mathjax/src/cjs/output/svg.js';
import { liteAdaptor } from '@mathjax/src/cjs/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from '@mathjax/src/cjs/handlers/html.js';
import TexError from '@mathjax/src/cjs/input/tex/TexError.js';
import { MapHandler } from '@mathjax/src/cjs/input/tex/MapHandler.js';
import type { CommandMap } from '@mathjax/src/cjs/input/tex/TokenMap.js';
import type { LiteElement } from '@mathjax/src/cjs/adaptors/lite/Element.js';
import '@mathjax/src/cjs/input/tex/base/BaseConfiguration.js';
import '@mathjax/src/cjs/input/tex/ams/AmsConfiguration.js';
import '@mathjax/src/cjs/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import '@mathjax/src/cjs/input/tex/cancel/CancelConfiguration.js';
import '@mathjax/src/cjs/input/tex/color/ColorConfiguration.js';
import '@mathjax/src/cjs/input/tex/gensymb/GensymbConfiguration.js';
import { MathJaxTexFont } from '@mathjax/mathjax-tex-font/cjs/svg.js';

import { MAX_NESTING, MAX_TEX_LENGTH } from '@webui/utils/formulaLimits';

import { isSafeDrawing } from './svgAllowlist';

/** A drawn formula: a standalone SVG in `currentColor`, and its box in ems of the text around it. */
export interface DrawnFormula {
    svg: string;
    width: number;
    /** Above the baseline. */
    height: number;
    /** Below the baseline. */
    depth: number;
}

restoreNavigator();

const UNITS_PER_EM = 1000;
const CACHE_LIMIT = 200;

// Formulas come from untrusted answers. The shared length and nesting caps keep a hostile one from freezing the app or
// overflowing the stack (on Hermes, or in native code where it can't be caught).
/** \pmb draws its argument twice, so nested ones double each time. */
const MAX_PMB_NESTING = 3;
const MAX_SIDE_EM = 1000;
/** Bounds the bitmap the phone draws the formula into. */
const MAX_AREA_EM = 5000;

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

// No formula may define macros (the newcommand package is left out too): their expansion has no overall limit.
(MapHandler.getMap('AMSmath-macros') as CommandMap).remove('DeclareMathOperator');

// Every glyph inline, so the SVG stands alone; one SVG per formula, since the phone can't break a line inside one.
const output = new SVG({ fontData: MathJaxTexFont, fontCache: 'none', linebreaks: { inline: false } });

/** A fresh parser for each formula: colors and labels it defines never reach another one. It adds about 0.2 ms to a drawing. */
function newDocument() {
    return mathjax.document('', {
        InputJax: new TeX({
            packages: ['base', 'ams', 'boldsymbol', 'cancel', 'color', 'gensymb'],
            // A formula that doesn't parse throws, so the caller shows its source instead of MathJax's message.
            formatError: (_jax: unknown, error: Error) => {
                throw error;
            },
        }),
        OutputJax: output,
    });
}

const cache = new Map<string, DrawnFormula | null>();

/** Whether the TeX is short and shallow enough to parse, and leaves out \mmlToken, which writes MathML (images, links, styles) directly. */
function isDrawable(tex: string): boolean {
    if (tex.length > MAX_TEX_LENGTH) return false;
    let depth = 0;
    let previous = '';
    const pmb: number[] = [];
    for (const [token] of tex.matchAll(/\\(?:[a-z]+|[^])|[{}]/gi)) {
        if (token === '\\mmlToken') return false;
        if (token === '{' || token === '\\left' || token === '\\begin') depth++;
        if (token === '{' && previous === '\\pmb') pmb.push(depth);
        if (token === '}' && pmb.at(-1) === depth) pmb.pop();
        if (token === '}' || token === '\\right' || token === '\\end') depth--;
        if (depth > MAX_NESTING || pmb.length > MAX_PMB_NESTING) return false;
        previous = token;
    }
    return true;
}

function draw(tex: string, display: boolean): DrawnFormula | null {
    if (!isDrawable(tex)) return null;
    const container: LiteElement = newDocument().convert(tex, { display, em: 16, ex: 8, containerWidth: 80 * 16 });
    const parts = adaptor.childNodes(container);
    if (parts.length !== 1) throw new Error(`drawn as ${parts.length} pieces, not one SVG`);
    const svg = parts[0] as LiteElement;
    const box = String(adaptor.getAttribute(svg, 'viewBox') ?? '').split(/\s+/).map(Number);
    if (box.length !== 4 || box.some((n) => !Number.isFinite(n))) throw new Error('drawn without a viewBox');
    if (!isSafeDrawing(adaptor.childNodes(svg))) throw new Error('drawn with something a formula may not hold');
    const [minX, minY, w, h] = box;
    const width = w / UNITS_PER_EM;
    const total = h / UNITS_PER_EM;
    if (width > MAX_SIDE_EM || total > MAX_SIDE_EM || width * total > MAX_AREA_EM) throw new Error('drawn too large');
    return {
        svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${w} ${h}">${adaptor.innerHTML(svg)}</svg>`,
        width,
        height: -minY / UNITS_PER_EM,
        depth: (h + minY) / UNITS_PER_EM,
    };
}

/** `draw`, where any failure is null. It is logged without the formula, which is part of the chat. */
function drawOrNull(tex: string, display: boolean): DrawnFormula | null {
    try {
        return draw(tex, display);
    } catch (error) {
        if (error instanceof TexError) return null;
        console.warn(`A ${tex.length}-character formula could not be drawn; showing its source. ${error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown error'}`);
        return null;
    }
}

/** The formula drawn as SVG, or null when it doesn't parse or can't be drawn safely; the caller then shows its source. */
export function texToSvg(tex: string, display: boolean): DrawnFormula | null {
    const key = `${display ? 'D' : 'I'}${tex}`;
    if (cache.has(key)) return cache.get(key) ?? null;
    const drawn = drawOrNull(tex, display);
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
    cache.set(key, drawn);
    return drawn;
}
