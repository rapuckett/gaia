// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Matched a word at a time, so a long run with no address costs no backtracking.
const WORD = /[^\s<>()\u2066-\u2069]+/g;
const ADDRESS = /^[^@]+@[^@]+\.\p{L}{2,}/u;

/** Lets a shown email address wrap after its `@` or before a dot, with zero-width spaces. For display only. */
export function breakEmails(text: string): string {
    if (!text.includes('@')) return text;
    return text.replace(WORD, (word) => (ADDRESS.test(word) ? word.replace(/@/g, '@\u200B').replace(/(?<=[^@\u200B])\.(?=.)/g, '\u200B.') : word));
}
