// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * Marks <html data-pointer> after a mouse, touch or pen press, and clears it on a key press.
 * Focus the app moves by itself (a dialog opening, a title taking focus) matches
 * :focus-visible when nothing was focused before, so a click would leave a ring behind;
 * index.css drops that ring for those targets while the mark is set.
 */
export function trackInputModality(root: HTMLElement = document.documentElement, target: Document = document): () => void {
    const pointer = () => { root.dataset.pointer = ''; };
    const key = (e: KeyboardEvent) => {
        // A modifier on its own, or a shortcut, is not a move toward the keyboard.
        if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
        delete root.dataset.pointer;
    };
    target.addEventListener('pointerdown', pointer, true);
    target.addEventListener('keydown', key, true);
    return () => {
        target.removeEventListener('pointerdown', pointer, true);
        target.removeEventListener('keydown', key, true);
        delete root.dataset.pointer;
    };
}
