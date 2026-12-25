// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** German labels carry soft hyphens (U+00AD) where a word may break; search, speech and copying use the word whole. */
const SOFT_HYPHEN = /\u00AD/g;

export function stripSoftHyphens(text: string): string {
    return text.replace(SOFT_HYPHEN, '');
}

/** Puts the plain text on the clipboard when a copied selection holds soft hyphens; returns false when it holds none. */
export function copyWithoutSoftHyphens(event: ClipboardEvent, selected: string): boolean {
    if (!selected.includes('\u00AD') || !event.clipboardData) return false;
    event.clipboardData.setData('text/plain', stripSoftHyphens(selected));
    event.preventDefault();
    return true;
}

/** Keeps soft hyphens out of what people copy from the UI. */
export function watchSoftHyphenCopy(target: Document = document): () => void {
    const onCopy = (event: ClipboardEvent) => { copyWithoutSoftHyphens(event, target.getSelection()?.toString() ?? ''); };
    target.addEventListener('copy', onCopy);
    return () => target.removeEventListener('copy', onCopy);
}
