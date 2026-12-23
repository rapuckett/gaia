// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import temml from 'temml';
import { log } from './logger';
import { MAX_NESTING, MAX_TEX_LENGTH } from './formulaLimits';

/** Commands that define macros: their expansion has no overall limit, so no formula may use them. */
const DEFINES_MACRO = new Set([
    '\\def', '\\gdef', '\\edef', '\\xdef', '\\global', '\\long', '\\let', '\\futurelet',
    '\\newcommand', '\\renewcommand', '\\providecommand',
]);

/** Whether the TeX is short and shallow enough to draw, and defines no macros. */
export function isDrawableFormula(tex: string): boolean {
    if (tex.length > MAX_TEX_LENGTH) return false;
    let depth = 0;
    for (const [token] of tex.matchAll(/\\(?:[a-z]+|[^])|[{}]/gi)) {
        if (DEFINES_MACRO.has(token)) return false;
        if (token === '{' || token === '\\left' || token === '\\begin') depth++;
        if (token === '}' || token === '\\right' || token === '\\end') depth--;
        if (depth > MAX_NESTING) return false;
    }
    return true;
}

/**
 * The formula as MathML, or null when it is too large, defines a macro, or the
 * renderer throws; the caller then shows its source. A formula that only fails
 * to parse comes back as the renderer's error markup, with the reason on hover.
 */
export function renderFormula(tex: string, display: boolean): string | null {
    if (!isDrawableFormula(tex)) return null;
    try {
        return temml.renderToString(tex, { displayMode: display, throwOnError: false, errorColor: 'var(--danger)' });
    } catch (error) {
        // Logged without the formula, which is part of the chat.
        log.ui.warn(`A ${tex.length}-character formula could not be drawn; showing its source. ${error instanceof Error ? error.name : 'Unknown error'}`);
        return null;
    }
}
