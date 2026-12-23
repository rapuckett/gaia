// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fontSizes } from './generated';

// The phone scale: each upstream role plus 2 pt, landing on Apple's text styles; prose stays at the web's 16.
// `display` is the greeting face and exists only on phones.
export const typeScale = {
    caption: fontSizes.caption + 2,
    label: fontSizes.label + 2,
    ui: fontSizes.ui + 2,
    body: fontSizes.body + 2,
    prose: fontSizes.prose,
    title: fontSizes.title + 2,
    display: 28,
} as const;

export type TypeRole = keyof typeof typeScale;

/** The web's `--read-leading`: the line height of answers and your messages (the generator skips `--read-*`; a test pins this copy to index.css). */
export const readLeading = 1.65;
