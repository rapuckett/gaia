// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** What the header's end holds in one layout; the unreachable sign is counted apart, as it never moves. */
export interface HeaderLayout {
    activity: boolean;
    /** Download and the private toggle are in the More menu, behind its button. */
    more: boolean;
    panel: boolean;
}

const TITLE_LETTERS = 6;

/** The start of the title that has to stay readable. */
export function titleSample(title: string): string {
    const letters = Array.from(title);
    return letters.length > TITLE_LETTERS ? `${letters.slice(0, TITLE_LETTERS).join('').trimEnd()}…` : title;
}

/** The layouts from fullest to emptiest: fold into More, then move activity into it, then the session panel. */
export function headerLayouts(narrow: boolean, panel: boolean): HeaderLayout[] {
    const layouts: HeaderLayout[] = [{ activity: true, more: narrow, panel }];
    if (!narrow) layouts.push({ activity: true, more: true, panel });
    layouts.push({ activity: false, more: true, panel });
    if (panel) layouts.push({ activity: false, more: true, panel: false });
    return layouts;
}

/**
 * The first layout that leaves the title `need`, and whether even the last one does. `room` is the width the title and the
 * end buttons share, so the answer never depends on the layout on screen and can't flip between two.
 */
export function fitHeader(layouts: HeaderLayout[], room: number | null, need: number | null, sign: boolean, button: number, gap: number): { layout: HeaderLayout; title: boolean } {
    if (room === null || need === null) return { layout: layouts[0]!, title: true };
    const found = layouts.find((l) => {
        const buttons = Number(l.activity) + (l.more ? 1 : 2) + Number(l.panel) + Number(sign);
        return room - buttons * button - gap >= Math.max(button, need);
    });
    return found ? { layout: found, title: true } : { layout: layouts[layouts.length - 1]!, title: false };
}
