// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

export interface DocsSizes {
    /** The body as last laid out, and how much of it is there only because things had stepped aside then. */
    body: number;
    gave: number;
    /** A title on its own line, shown or not; 0 where it shares the buttons' row. */
    title: number;
    intro: number;
    /** The count line, the pills at their own height, and the first two pills (`next` is 0 until measured). */
    count: number;
    pills: number;
    pill: number;
    next: number;
    /** How much of a further pill has to show for its first line to be read. */
    readable: number;
    /** The space between the documents and the conversation. */
    below: number;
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
    /** The cap ends on a whole document, because too little of the next one would show. */
    clipped: boolean;
    /** Space to leave under the documents. */
    gap: number;
}

export const AMPLE_ROOM: DocsRoom = { misses: false, titleAway: false, countAway: false, oneLine: false, clipped: false, gap: 0 };

/**
 * Shares the page under the header's buttons between the title, the documents and the conversation. With the keyboard
 * down the conversation keeps a third: the title gives way first, then the documents. Sizes only, never what is in them.
 */
export function docsRoom(sizes: DocsSizes, keyboardUp: boolean, was: DocsRoom): DocsRoom {
    const { body, gave, title, intro, count, pills, pill, next, readable, around, gap, fade, slack } = sizes;
    const below = keyboardUp ? 0 : sizes.below;
    const withTitle = body - gave;
    const withoutTitle = withTitle + title;
    const countRoom = count > 0 ? count + gap : 0;
    const onePill = pill + (pills > pill + 1 ? fade : 0);
    const oneDoc = around + countRoom + onePill;
    const spare = (kept: boolean) => (kept ? slack : 0);
    const misses = withTitle - intro < oneDoc + below + spare(was.misses);
    const oneLine = (countAway: boolean) => countAway && withoutTitle - intro < around + onePill;
    // With the keyboard up there is no third to keep: the title and the count leave together, for one whole document.
    if (keyboardUp) return { ...AMPLE_ROOM, misses, titleAway: misses, countAway: misses, oneLine: oneLine(misses) };
    const third = Math.ceil(withoutTitle / 3);
    const titleAway = title > 0 && withTitle - intro - (around + countRoom + pills) - below < third + spare(was.titleAway);
    const countAway = withoutTitle - intro < oneDoc + below + spare(was.countAway);
    const floor = countAway ? around + onePill : oneDoc;
    // Where not even one document and the space fit, the space goes.
    const spaced = withoutTitle - intro >= floor + below ? below : 0;
    const cap = Math.max(floor, (titleAway ? withoutTitle : withTitle) - intro - third - spaced);
    // Where the second and third pills would start: a cut just past either shows an edge with nothing to read.
    const header = around + (countAway ? 0 : countRoom);
    const second = pill + gap;
    const starts = next > 0 ? [second, second + next + gap] : [second];
    const area = cap - header;
    const start = starts.filter((s) => s <= area).pop();
    const clipped = start !== undefined && pills > area && area - start < readable + spare(was.clipped);
    return { misses, titleAway, countAway, oneLine: oneLine(countAway), maxHeight: clipped ? header + start : cap, clipped, gap: spaced };
}
