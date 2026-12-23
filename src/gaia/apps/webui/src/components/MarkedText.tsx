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
function Marked({ text, piece }: { text: string; piece?: RenderPiece }) {
    return <>{text.split(MARKED).map((part, i) => (i % 2 ? <bdi dir="ltr" key={i}>{piece ? piece(part) : <IsolatedRuns text={part} />}</bdi> : part))}</>;
}

/** A translated line with marked params, its bracketed English set apart as the quieter gloss; `piece` draws each marked param. */
export function MarkedText({ text, piece }: { text: string; piece?: RenderPiece }) {
    const [own, english] = bracketParts(text);
    if (english === undefined) return <Marked text={own} piece={piece} />;
    return <><Marked text={own} piece={piece} />{' '}<small className="i18n-gloss" lang="en"><Marked text={english} piece={piece} /></small></>;
}
