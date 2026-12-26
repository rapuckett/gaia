// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Fragment } from 'react';

const ISLAND = /⁦([^⁦⁩]*)⁩/;

/** Running text where each `isolate(id, 'ltr')` island becomes one unbreakable unit that wraps whole, and breaks inside only when wider than the line. */
export function IdRuns({ text }: { text: string }) {
    return (
        <>
            {text.split(ISLAND).map((part, i) => (i % 2 === 1
                ? <bdi key={i} dir="ltr" className="id-unit">{part}</bdi>
                : <Fragment key={i}>{part}</Fragment>))}
        </>
    );
}
