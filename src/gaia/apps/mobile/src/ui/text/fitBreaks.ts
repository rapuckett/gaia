// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Where drawn text may break: a break point stays only in a word that can't fit a line by itself (the browser and Android would
// otherwise use one to fill a line), and a model's or provider's name that fits a line moves to the next one whole.
import { glossParts } from '@webui/i18n/registry';

// Inter's advance widths per 1000 units of text size, so a word is sized before it is drawn (native text can't measure a word).
const CHARS = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~äöüÄÖÜßéèêàçñ’‘“”„…–—›‹«»·\u00A0×€';
const REGULAR = [281, 288, 466, 633, 642, 982, 644, 300, 365, 365, 501, 662, 288, 460, 288, 360, 631, 407, 610, 618, 646, 593, 620, 566, 619, 620, 288, 302, 662, 662, 662, 511, 966, 690, 654, 730, 722, 601, 590, 746, 743, 269, 571, 672, 565, 903, 753, 765, 639, 765, 644, 642, 646, 744, 690, 985, 682, 679, 629, 365, 360, 365, 471, 456, 323, 562, 612, 571, 612, 583, 370, 613, 591, 242, 242, 549, 242, 876, 591, 600, 612, 612, 376, 528, 327, 591, 562, 818, 546, 562, 552, 426, 333, 426, 662, 562, 600, 591, 690, 765, 744, 616, 583, 583, 583, 562, 571, 591, 261, 261, 440, 440, 421, 864, 500, 1000, 384, 384, 583, 583, 288, 281, 662, 667];
const BOLD = [237, 338, 552, 649, 655, 1016, 672, 339, 377, 377, 559, 679, 334, 468, 334, 388, 674, 431, 630, 646, 676, 622, 649, 582, 651, 649, 334, 343, 679, 679, 679, 560, 1016, 747, 662, 740, 722, 607, 587, 750, 747, 281, 584, 719, 565, 932, 762, 771, 648, 777, 657, 655, 667, 732, 747, 1038, 738, 731, 664, 377, 388, 377, 487, 476, 365, 581, 630, 588, 630, 596, 398, 632, 623, 271, 271, 580, 271, 913, 623, 613, 630, 630, 407, 560, 366, 623, 600, 850, 580, 602, 573, 469, 372, 469, 679, 581, 613, 623, 747, 771, 732, 657, 596, 596, 596, 581, 588, 623, 311, 311, 540, 532, 510, 1002, 500, 1000, 431, 431, 660, 660, 334, 237, 679, 685];

export interface WordFont {
    size: number;
    /** Heavier than regular: measured with the bold widths, which only errs toward keeping a break. */
    heavy: boolean;
}

// Soft hyphens, joiners and direction marks take no room.
const UNDRAWN = /[\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069]/g;

/** An estimate that errs wide: no kerning, and an unknown character takes a whole em. */
export function wordWidth(word: string, { size, heavy }: WordFont): number {
    const widths = heavy ? BOLD : REGULAR;
    let units = 0;
    for (const char of word.replace(UNDRAWN, '')) units += widths[CHARS.indexOf(char)] ?? 1000;
    return (units * size) / 1000;
}

// What moves to the next line whole: up to a space or a hyphen, with its punctuation and any no-break space.
const PIECE = /[^ \n\t-]+-?/g;

// Private-use characters round a name in a drawn form; they never reach the screen.
const OPEN = '\uE000';
const CLOSE = '\uE001';
const MARKS = /[\uE000\uE001]/g;
// A name with the punctuation that touches it.
const NAMED = /[^ \n\t\uE000\uE001]*\uE000[^\uE000\uE001]*\uE001[^ \n\t\uE000\uE001]*/g;

export const markName = (name: string) => `${OPEN}${name}${CLOSE}`;

export const unmarked = (text: string) => text.replace(MARKS, '');

const glued = (text: string) => text.replace(/ /g, '\u00A0').replace(/-/g, '\u2011');

/** Each marked name that fits `room` with its punctuation, made unbreakable; a wider path breaks between folders first. */
function keepNames(text: string, room: number, font: WordFont): string {
    const fits = (part: string) => wordWidth(part, font) <= room - 1;
    return text.replace(NAMED, (run) => {
        const unit = unmarked(run);
        if (fits(unit)) return glued(unit).replace(/([\\/])(?=[^\\/])/g, '$1\u2060');
        const parts = unit.match(/[\\/]*[^\\/]+[\\/]*/g);
        return parts && parts.length > 1 ? parts.map((part) => (fits(part) ? glued(part) : part)).join('\u200B') : unit;
    });
}

function fit(text: string, room: number, font: WordFont): string {
    // The margin covers a box measured in whole points.
    return keepNames(text, room, font).replace(PIECE, (piece) => (piece.includes('\u00AD') && wordWidth(piece, font) <= room - 1 ? piece.replace(/\u00AD/g, '') : piece));
}

/** `line` without the break points of the words that fit `room`, and with its names kept whole; an English gloss in it is drawn in `gloss`, its own size. */
export function fitBreaks(line: string, room: number, font: WordFont, gloss: WordFont): string {
    const parts = glossParts(line);
    if (!parts) return unmarked(fit(line, room, font));
    return unmarked(parts.map((part) => fit(part.text, room, part.gloss ? gloss : font)).join(''));
}
