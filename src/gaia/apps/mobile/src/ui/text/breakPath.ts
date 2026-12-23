// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Lets a shown path wrap after a folder separator: a zero-width space after each `/` or `\` that has a name on both sides. For display only, never for text that is copied, sent or spoken. */
export function breakPath(text: string): string {
    return text.replace(/([^\s\\/\u2066-\u2069][\\/]+)(?=[^\s\\/\u2066-\u2069])/g, '$1\u200B');
}
