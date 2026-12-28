// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

export interface DocsSizes {
    /** The body as last laid out, and how much of it is there only because things had stepped aside then. */
    body: number;
    gave: number;
    /** A title on its own line, shown or not; 0 where it shares the buttons' row. */
    title: number;
    intro: number;
    /** The count line, the pills at their own height, and the first pill. */
    count: number;
    pills: number;
    pill: number;
    /** The documents bar's padding and its gap under the count line. */
    around: number;
    gap: number;
    /** The height of the fade that says more follows. */
    fade: number;
    /** What has to be spare before something comes back. */
    slack: number;
}

export interface DocsRoom {
    /** One whole document does not fit while the title is there. */
    misses: boolean;
    titleAway: boolean;
    countAway: boolean;
    oneLine: boolean;
    /** The documents bar's cap; past it the pills scroll. */
    maxHeight?: number;
}

export const AMPLE_ROOM: DocsRoom = { misses: false, titleAway: false, countAway: false, oneLine: false };

/**
 * Shares the page under the header's buttons between the title, the documents and the conversation. With the keyboard
 * down the conversation keeps a third: the title gives way first, then the documents. Sizes only, never what is in them.
 */
export function docsRoom(sizes: DocsSizes, keyboardUp: boolean, was: DocsRoom): DocsRoom {
    const { body, gave, title, intro, count, pills, pill, around, gap, fade, slack } = sizes;
    const withTitle = body - gave;
    const withoutTitle = withTitle + title;
    const countRoom = count > 0 ? count + gap : 0;
    const onePill = pill + (pills > pill + 1 ? fade : 0);
    const oneDoc = around + countRoom + onePill;
    const spare = (kept: boolean) => (kept ? slack : 0);
    const misses = withTitle - intro < oneDoc + spare(was.misses);
    const oneLine = (countAway: boolean) => countAway && withoutTitle - intro < around + onePill;
    // With the keyboard up there is no third to keep: the title and the count leave together, for one whole document.
    if (keyboardUp) return { misses, titleAway: misses, countAway: misses, oneLine: oneLine(misses) };
    const third = Math.ceil(withoutTitle / 3);
    const titleAway = title > 0 && withTitle - intro - (around + countRoom + pills) < third + spare(was.titleAway);
    const countAway = withoutTitle - intro < oneDoc + spare(was.countAway);
    const floor = countAway ? around + onePill : oneDoc;
    const maxHeight = Math.max(floor, (titleAway ? withoutTitle : withTitle) - intro - third);
    return { misses, titleAway, countAway, oneLine: oneLine(countAway), maxHeight };
}
