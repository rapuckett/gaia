// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { bracketParts } from '../i18n/registry';
import { IsolatedRuns } from './IsolatedRuns';

/** Marks a param (a number with its unit, a path, a tool name) for `MarkedText` to keep left to right, each RTL word in it isolated. */
export const markLtr = (text: string): string => `${text}`;
const MARKED = /([^]*)/;

type RenderPiece = (piece: string) => ReactNode;

/** Text with each marked piece in its own left-to-right `<bdi>`. */
function Marked({ text, piece, code }: { text: string; piece?: RenderPiece; code?: boolean }) {
    return <>{text.split(MARKED).map((part, i) => (i % 2
        ? <bdi dir="ltr" key={i}>{piece ? piece(part) : <IsolatedRuns text={part} />}</bdi>
        : code ? <IsolatedRuns key={i} text={part} /> : part))}</>;
}

/**
 * A translated line with marked params, its bracketed English set apart as the quieter gloss; `piece` draws each marked param.
 * `code` isolates each RTL word of the unmarked text too, for a line that may quote a command.
 */
export function MarkedText({ text, piece, code }: { text: string; piece?: RenderPiece; code?: boolean }) {
    const [own, english] = bracketParts(text);
    if (english === undefined) return <Marked text={own} piece={piece} code={code} />;
    return <><Marked text={own} piece={piece} code={code} />{' '}<small className="i18n-gloss" lang="en"><Marked text={english} piece={piece} code={code} /></small></>;
}
