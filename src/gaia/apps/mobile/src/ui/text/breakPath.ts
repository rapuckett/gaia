// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** How the PC names its own folders to a phone (pc_folder_hider in ui/security.py). */
export const FOLDER_STAND_IN = /\[(?:GAIA's folder|your home folder|a home folder)\]/;

/** Joins each stand-in's words with no-break spaces, so a line breaks inside one only when it is wider than the line. For display only. */
export function wholeFolderNames(text: string): string {
    return text.replace(new RegExp(FOLDER_STAND_IN, 'g'), (name) => name.replace(/ /g, '\u00a0'));
}

/** Lets a shown path wrap after a folder separator: a zero-width space after each `/` or `\` that has a name on both sides. For display only, never for text that is copied, sent or spoken. */
export function breakPath(text: string): string {
    return text.replace(/([^\s\\/\u2066-\u2069][\\/]+)(?=[^\s\\/\u2066-\u2069])/g, '$1\u200B');
}
