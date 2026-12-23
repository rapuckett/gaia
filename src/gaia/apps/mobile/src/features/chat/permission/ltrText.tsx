// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Text, type TextProps } from '@/ui';

const STRONG = /[\p{L}\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/** Whether a paragraph guessed from its first letter runs left to right in any UI language. */
function startsLtr(text: string): boolean {
    const first = STRONG.exec(text)?.[0];
    return first !== undefined && !RIGHT_TO_LEFT.test(first);
}

/** `text` as one left-to-right run, for drawing only. It opens with a mark of its own, so a text in brackets doesn't pass for a translation's gloss. */
export const heldLtr = (text: string): string => `\u200E\u2066${text}\u2069`;

/**
 * Text that reads left to right whatever it starts with. Android ignores `dir` and guesses from the first letter, so a
 * text that would run the other way is held; its label stays as given, and it can't be selected, so no mark is copied.
 */
export function LtrText({ text, selectable, accessibilityLabel, ...look }: Omit<TextProps, 'children' | 'dir'> & { text: string }) {
    const held = text.trim() !== '' && !startsLtr(text);
    return (
        <Text {...look} dir="ltr" selectable={selectable && !held} accessibilityLabel={accessibilityLabel ?? (held ? text : undefined)}>
            {held ? heldLtr(text) : text}
        </Text>
    );
}
