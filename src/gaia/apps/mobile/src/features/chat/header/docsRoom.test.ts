// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { AMPLE_ROOM, docsRoom, type DocsSizes } from './docsRoom';

const SIZES: DocsSizes = { body: 400, gave: 0, title: 80, intro: 0, count: 90, pills: 214, pill: 105, next: 105, readable: 43, below: 8, around: 8, gap: 4, fade: 24, slack: 8 };

it('keeps the title and the count together with the keyboard up, with no cap or space', () => {
    expect(docsRoom(SIZES, true, AMPLE_ROOM)).toEqual({ ...AMPLE_ROOM });
    expect(docsRoom({ ...SIZES, body: 200 }, true, AMPLE_ROOM)).toEqual({ ...AMPLE_ROOM, misses: true, titleAway: true, countAway: true });
});

it('counts the space above the conversation inside what the conversation leaves', () => {
    const five = docsRoom({ ...SIZES, pills: 541 }, false, AMPLE_ROOM);
    // 480 without the title: a third for the conversation, then the space, then the documents.
    expect(five).toMatchObject({ gap: 8, maxHeight: 480 - 160 - 8, clipped: false });
});

// The second document starts 109 down the pills, under 8 of padding and 94 of count line.
const SECOND = 8 + 94 + 109;

it('ends on a whole document until the next one shows its first line', () => {
    const at = (body: number, was = AMPLE_ROOM) => docsRoom({ ...SIZES, body }, false, was);
    expect(at(312)).toMatchObject({ clipped: true, maxHeight: SECOND });
    expect(at(313)).toMatchObject({ clipped: false, maxHeight: SECOND + 43 });
    // Once ended on a whole document, it takes the slack to show more again.
    expect(at(313, at(312))).toMatchObject({ clipped: true, maxHeight: SECOND });
    expect(at(325, at(312))).toMatchObject({ clipped: false });
});

it('decides the same before and after the title has left the page', () => {
    const before = docsRoom(SIZES, false, AMPLE_ROOM);
    expect(docsRoom({ ...SIZES, body: 480, gave: 80 }, false, before)).toEqual(before);
});
