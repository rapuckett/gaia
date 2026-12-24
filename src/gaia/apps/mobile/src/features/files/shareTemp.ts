// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Directory, File, Paths } from 'expo-file-system';

export const SHARE_IMAGE_PREFIX = 'gaia-image-';
export const PASTED_FOLDER = 'pasted';
const OWN_FOLDERS = ['pc-files', 'pc-audio', 'chat-exports', PASTED_FOLDER];
/** What earlier versions left at the top of the cache for a pasted text or image. */
const OLD_PASTE = /^(pasted-text-\d+-lines\.txt|screenshot-\d{4}(-\d{2}){5}\.png)$/;

/** A new file for something pasted, in a place of its own, so a second paste of the same name never replaces one still uploading. */
export function pastedFile(name: string): File {
    const folder = new Directory(Paths.cache, PASTED_FOLDER);
    folder.create({ idempotent: true, intermediates: true });
    const file = new File(folder, `${Date.now()}-${name}`);
    file.create({ overwrite: true });
    return file;
}

/**
 * Deletes what the app left in its own cache names; nothing else in the cache is touched. It runs at launch and while the
 * demo swaps the app out, when no composer is mounted, so no attached or uploading file is among them.
 */
export function sweepTempFiles(): void {
    for (const name of OWN_FOLDERS) {
        const folder = new Directory(Paths.cache, name);
        if (folder.exists) folder.delete();
    }
    for (const entry of new Directory(Paths.cache).list()) {
        if (entry instanceof File && (entry.name.startsWith(SHARE_IMAGE_PREFIX) || OLD_PASTE.test(entry.name))) entry.delete();
    }
}
