// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import type { TurnFileChange } from '../../types/changes';
import { UNDO_LIST_MAX, sharedNameFolders, undoGroups, undoListHead } from '../undoGroups.core';

const file = (path: string, change: TurnFileChange['change']): TurnFileChange => ({ path, change, tool: null });

describe('undoGroups', () => {
    it('groups by what undo does, in a fixed order, leaving empty groups out', () => {
        const groups = undoGroups([file('d', 'deleted'), file('e', 'edited')]);
        expect(groups.map((g) => [g.change, g.paths])).toEqual([['edited', ['e']], ['deleted', ['d']]]);
    });

    it('lists the first files and counts the rest', () => {
        const paths = Array.from({ length: UNDO_LIST_MAX + 2 }, (_, i) => `f${i}`);
        expect(undoListHead(paths)).toEqual({ shown: paths.slice(0, UNDO_LIST_MAX), more: 2 });
        expect(undoListHead(['a'])).toEqual({ shown: ['a'], more: 0 });
    });
});

describe('sharedNameFolders', () => {
    it('gives only files sharing a name the shortest folders that tell them apart', () => {
        const folders = sharedNameFolders(['/w/2025/reports/q3.md', '/w/2026/reports/q3.md', 'C:\\w\\notes\\q3.md', '/w/other.md']);
        expect([...folders]).toEqual([
            ['/w/2025/reports/q3.md', '2025/reports'],
            ['/w/2026/reports/q3.md', '2026/reports'],
            ['C:\\w\\notes\\q3.md', 'notes'],
        ]);
    });
});
