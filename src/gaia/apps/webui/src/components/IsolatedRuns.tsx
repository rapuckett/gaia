// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Fragment } from 'react';
import { bidiRuns, type RunStyle } from '../utils/bidiRuns.core';

/**
 * `text` with each right-to-left run in its own `<bdi>`, cut by `bidiRuns`:
 * by default every RTL word of a command, path or code alone, so the words keep
 * their written order; `prose` keeps a sentence together, commas and numbers included.
 */
export function IsolatedRuns({ text, style = 'code' }: { text: string; style?: RunStyle }) {
    let at = 0;
    return (
        <>
            {bidiRuns(text, style).map((run) => {
                const key = at;
                at += run.text.length;
                if (run.kind === 'plain') return run.text;
                return run.kind === 'rtl'
                    ? <bdi key={key} dir="rtl" data-run="rtl">{run.text}</bdi>
                    : <bdi key={key} data-run={run.kind}>{run.text}</bdi>;
            })}
        </>
    );
}

/** One line of a file: a prose line runs its own way in an isolate, a code line keeps the code rule. */
export function FileLine({ text, style }: { text: string; style: RunStyle }) {
    return style === 'prose'
        ? <bdi dir="auto" data-line="prose"><IsolatedRuns text={text} style="prose" /></bdi>
        : <IsolatedRuns text={text} />;
}

/** A command, path or other value that reads left to right in any language, its RTL words isolated. */
export function LtrValue({ text }: { text: string }) {
    return <bdi dir="ltr"><IsolatedRuns text={text} /></bdi>;
}

/** A path that wraps only after a separator, its text unchanged. A part longer than the line breaks at any letter. */
export function PathRuns({ text }: { text: string }) {
    return (
        <>
            {(text.match(/^[\\/]*[^\\/]*[\\/]*|[^\\/]+[\\/]*/g) ?? []).map((part, i) => (
                <Fragment key={i}>{i > 0 && <wbr />}<span className="path-part"><IsolatedRuns text={part} /></span></Fragment>
            ))}
        </>
    );
}
