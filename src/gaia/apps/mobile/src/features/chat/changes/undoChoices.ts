// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import type { TurnChanges } from '@/api/client.types';

/** A changed file as either undo lists it; `message_ids` only in the chat's list. */
export type UndoFile = Pick<TurnChanges['files'][number], 'path' | 'change' | 'turn_start'> & { message_ids?: readonly number[] };

/** One shown path and how many changed files have it. */
export interface AlikeFiles {
    path: string;
    count: number;
}

export interface UndoChoices {
    /** Can be chosen on the phone. */
    here: UndoFile[];
    /** Shown with the same path as another changed file, so the phone can't say which one it means. */
    alike: AlikeFiles[];
    /** The PC refused the choice. */
    refused: UndoFile[];
}

// How the PC names its own folders to a phone (hide_pc_folders in ui/security.py); an older PC can't match such a path.
const SHORTENED = /\[(?:GAIA's folder|your home folder|a home folder)\]/;

/** Each shown path once, in order, with how many of `paths` it stands for. */
export function countAlike(paths: readonly string[]): AlikeFiles[] {
    return [...new Set(paths)].map((path) => ({ path, count: paths.filter((other) => other === path).length }));
}

/** The files with a separate original, by what the phone can do about it. */
export function undoChoices(files: readonly UndoFile[], refused: readonly string[] = []): UndoChoices {
    const alike = countAlike(files.map((file) => file.path)).filter((file) => file.count > 1);
    const choices = files.filter((file) => file.turn_start);
    const single = choices.filter((file) => !alike.some((other) => other.path === file.path));
    return {
        here: single.filter((file) => !refused.includes(file.path)),
        alike: alike.filter((file) => choices.some((choice) => choice.path === file.path)),
        refused: single.filter((file) => refused.includes(file.path)),
    };
}

const listKey = (files: readonly UndoFile[]) => JSON.stringify(files.map((file) => [file.path, file.change, file.turn_start ?? null, file.message_ids ?? null]));

/** Which files an open undo question takes back to their original, and whether its list changed since it was asked. */
export function useUndoChoices(files: readonly UndoFile[]) {
    const [asked, setAsked] = useState<string | null>(null);
    const [ticked, setTicked] = useState<readonly string[]>([]);
    const [refused, setRefused] = useState<{ key: string; paths: readonly string[] } | null>(null);
    const key = listKey(files);
    const choices = undoChoices(files, refused?.key === key ? refused.paths : []);
    /** Never holds a file that isn't among the boxes shown. */
    const sent = ticked.filter((path) => choices.here.some((file) => file.path === path));
    return {
        ...choices,
        changed: asked !== null && asked !== key,
        ticked: sent,
        setTicked,
        /** Starts the question on the files shown now, with nothing ticked. */
        ask: () => {
            setAsked(key);
            setTicked([]);
        },
        /** The PC didn't know a ticked file: this list stops offering it, so the same refusal can't repeat. */
        refuse: () => {
            const shortened = sent.filter((path) => SHORTENED.test(path));
            const paths = shortened.length ? shortened : sent;
            setRefused((before) => ({ key, paths: [...(before?.key === key ? before.paths : []), ...paths] }));
        },
    };
}
