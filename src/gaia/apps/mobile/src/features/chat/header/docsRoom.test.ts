// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { AMPLE_ROOM, docsRoom, type DocsSizes } from './docsRoom';

const SIZES: DocsSizes = { body: 400, gave: 0, title: 80, intro: 0, count: 90, pills: 220, pill: 105, around: 8, gap: 4, fade: 24, slack: 8 };

it('keeps the title and the count together with the keyboard up, with no cap', () => {
    expect(docsRoom(SIZES, true, AMPLE_ROOM)).toEqual({ misses: false, titleAway: false, countAway: false, oneLine: false });
    expect(docsRoom({ ...SIZES, body: 200 }, true, AMPLE_ROOM)).toEqual({ misses: true, titleAway: true, countAway: true, oneLine: false });
});

it('decides the same before and after the title has left the page', () => {
    const before = docsRoom(SIZES, false, AMPLE_ROOM);
    expect(docsRoom({ ...SIZES, body: 480, gave: 80 }, false, before)).toEqual(before);
});
