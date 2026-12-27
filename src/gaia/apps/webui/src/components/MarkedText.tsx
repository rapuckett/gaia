// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { bracketParts } from '../i18n/registry';
import { IsolatedRuns } from './IsolatedRuns';

/** Marks a param (a number with its unit, a path, a tool name) for `MarkedText` to keep left to right, each RTL word in it isolated. */
export const markLtr = (text: string): string => `${text}`;
const MARKED = /([^]*)/;

type RenderPiece = (piece: string) => ReactNode;

/** What a sentence sets right after a name, which never starts a line. */
const CLOSING = /^\u2069?[.,;:!?،؛؟…)\]»”’]+/;
const OPENED = /[\u2066\u2068]$/;

/** Text with each marked piece in its own left-to-right `<bdi>`. `hold` keeps the punctuation after a piece on its line, in a unit that runs `holdDir`. */
function Marked({ text, piece, code, hold, holdDir }: { text: string; piece?: RenderPiece; code?: boolean; hold?: boolean; holdDir?: 'ltr' }) {
    const parts = text.split(MARKED);
    // The unit takes both ends of an isolate around the piece, or neither.
    const held = (i: number): [string, string] => {
        const closing = hold && i % 2 ? CLOSING.exec(parts[i + 1])?.[0] : undefined;
        if (!closing) return ['', ''];
        const opening = closing.startsWith('\u2069') ? OPENED.exec(parts[i - 1])?.[0] : '';
        return opening === undefined ? ['', ''] : [opening, closing];
    };
    return <>{parts.map((part, i) => {
        if (i % 2) {
            const [opening, closing] = held(i);
            const marked = <bdi dir="ltr" key={i}>{piece ? piece(part) : <IsolatedRuns text={part} />}</bdi>;
            return closing ? <span className="id-held" dir={holdDir} key={i}>{opening}{marked}{closing}</span> : marked;
        }
        const rest = part.slice(i ? held(i - 1)[1].length : 0, i + 1 < parts.length ? part.length - held(i + 1)[0].length : undefined);
        return code ? <IsolatedRuns key={i} text={rest} /> : rest;
    })}</>;
}

/**
 * A translated line with marked params, its bracketed English set apart as the quieter gloss; `piece` draws each marked param.
 * `code` isolates each RTL word of the unmarked text too, for a line that may quote a command. `hold` keeps a comma or
 * a period on the line of the param before it.
 */
export function MarkedText({ text, piece, code, hold }: { text: string; piece?: RenderPiece; code?: boolean; hold?: boolean }) {
    const [own, english] = bracketParts(text);
    if (english === undefined) return <Marked text={own} piece={piece} code={code} hold={hold} />;
    return <><Marked text={own} piece={piece} code={code} hold={hold} />{' '}<small className="i18n-gloss" lang="en"><Marked text={english} piece={piece} code={code} hold={hold} holdDir="ltr" /></small></>;
}
