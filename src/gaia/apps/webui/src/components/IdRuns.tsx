// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { MarkedText } from './MarkedText';

const idUnit = (id: string) => <span className="id-unit" dir="ltr">{id}</span>;

/** Running text whose `markLtr(id)` params each become one unit: wrapped whole to the next line, broken inside only when wider than the line, the punctuation after it always beside it. */
export function IdRuns({ text }: { text: string }) {
    return <MarkedText text={text} piece={idUnit} hold />;
}
