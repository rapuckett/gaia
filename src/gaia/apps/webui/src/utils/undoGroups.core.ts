// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** How the confirmation before an undo lists a turn's files. Shared by the web dialog and the phone. */

import type { MessageKey } from '../i18n/registry';
import type { TurnFileChange } from '../types/changes';

/** Files shown per group before "+N more". */
export const UNDO_LIST_MAX = 5;

const GROUPS: ReadonlyArray<{ change: TurnFileChange['change']; heading: MessageKey }> = [
    { change: 'edited', heading: 'turnUndo.group.edited' },
    { change: 'created', heading: 'turnUndo.group.created' },
    { change: 'deleted', heading: 'turnUndo.group.deleted' },
];

/** The turn's files by what undoing does to them; an empty group is left out. */
export function undoGroups(files: readonly TurnFileChange[]) {
    return GROUPS.map(({ change, heading }) => ({
        change,
        heading,
        paths: files.filter((f) => f.change === change).map((f) => f.path),
    })).filter((group) => group.paths.length > 0);
}

/** The files to list and how many more there are. */
export function undoListHead(paths: readonly string[]) {
    const shown = paths.slice(0, UNDO_LIST_MAX);
    return { shown, more: paths.length - shown.length };
}

/** For each path whose file name another path shares, the shortest run of parent folders that tells it apart. */
export function sharedNameFolders(paths: readonly string[]): Map<string, string> {
    const split = [...new Set(paths)].map((path) => ({ path, parts: path.split(/[\\/]/).filter(Boolean) }));
    const folders = new Map<string, string>();
    for (const { path, parts } of split) {
        const others = split.filter((o) => o.path !== path && o.parts[o.parts.length - 1] === parts[parts.length - 1]);
        if (!others.length) continue;
        let depth = 2;
        const tail = (p: string[]) => p.slice(-depth).join('/');
        while (depth < parts.length && others.some((o) => tail(o.parts) === tail(parts))) depth++;
        const folder = parts.slice(-depth, -1).join('/');
        if (folder) folders.set(path, folder);
    }
    return folders;
}
