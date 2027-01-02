// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { nameWidth } from '@/ui/text/cutName';
import type { WordFont } from '@/ui/text/fitBreaks';

const EXTENSION = /\.[^.\s]{1,10}$/;

/** No break at a space or a hyphen. */
const glued = (text: string) => text.replace(/ /g, '\u00A0').replace(/-/g, '\u2011');

/** A file name as it is drawn on lines `room` wide: in one piece when it fits a line, else wrapped with its extension in one piece. For display only. */
export function wholeName(name: string, room: number, font: WordFont): string {
    const fits = (part: string) => nameWidth(part, font) <= room - 1;
    if (fits(name)) return glued(name);
    const extension = EXTENSION.exec(name)?.[0] ?? '';
    if (!extension) return name;
    const stem = name.slice(0, -extension.length);
    const lastWord = stem.slice(Math.max(stem.lastIndexOf(' '), stem.lastIndexOf('-')) + 1);
    // A last word wider than a line is split anywhere, so the extension gets a break before it.
    return `${stem}${fits(lastWord + extension) ? '' : '\u200B'}${glued(extension)}`;
}
