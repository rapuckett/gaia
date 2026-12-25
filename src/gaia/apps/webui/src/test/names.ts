// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A text matcher for a name the UI may cut into a head and a tail (SplitName), so one query still finds it. */
export const nameOf = (name: string) => (content: string, el: Element | null): boolean =>
    content === name || (!!el?.classList.contains('split-name') && el.textContent === name);
