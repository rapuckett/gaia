// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { markJoiners } from './joiners';

describe('a zero-width joiner', () => {
    it.each([
        ['in an address', 'al\u200Cice@x.com', 'al[U+200C]ice@x.com'],
        ['in a word', 'pay\u200Dpal', 'pay[U+200D]pal'],
        ['at the start and the end', '\u200Cab\u200D', '[U+200C]ab[U+200D]'],
        ['between a Persian and a Latin letter', '\u0645\u06CC\u200Ca', '\u0645\u06CC[U+200C]a'],
        ['after Arabic letters in an address', '\u0645\u06CC\u200C@x.com', '\u0645\u06CC[U+200C]@x.com'],
        ['twice in a Persian word', '\u0645\u06CC\u200C\u200C\u06AF', '\u0645\u06CC[U+200C][U+200C]\u06AF'],
        ['before an emoji and after a letter', 'a\u200D\u{1F525}', 'a[U+200D]\u{1F525}'],
    ])('shows as its code %s', (_, text, shown) => {
        expect(markJoiners(text)).toBe(shown);
    });

    it.each([
        ['a Persian word', '\u0627\u06CC\u0646 \u067E\u06CC\u0627\u0645 \u0686\u0647 \u0645\u06CC\u200C\u06AF\u0648\u06CC\u062F\u061F'],
        ['a Hindi word', '\u0915\u094D\u200D\u0937'],
        ['a Malayalam word that ends in one', '\u0D05\u0D35\u0D28\u0D4D\u200D \u0D35\u0D28\u0D4D\u0D28\u0D41.'],
        ['an emoji family', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
        ['an emoji with a skin tone', '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}'],
        ['no joiner', 'alice@x.com'],
    ])('stays as written in %s', (_, text) => {
        expect(markJoiners(text)).toBe(text);
    });
});
