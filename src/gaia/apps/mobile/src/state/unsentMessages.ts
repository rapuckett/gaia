// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

import { inDemo } from './demo';

// Beside the new-chat draft (newChatDraft.ts), and like it one entry per paired PC.
const keyOf = (pcId: string) => `gaia:draft:unsent:${pcId}`;

/** What a PC's chats have not sent, by chat; the reader checks each entry. */
export interface UnsentMessages {
    undecided: Record<string, unknown>;
    held: Record<string, unknown>;
    /** What the chat the new-chat line waits for is made with; the reader checks it. */
    newChat?: unknown;
    /** Texts on their way back to the new chat's box. */
    box?: string;
    /** The permission mode those were written in; the reader checks it. */
    boxMode?: unknown;
}

const EMPTY: UnsentMessages = { undecided: {}, held: {} };

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// In order, so an older write never lands on a newer one or on a removal.
let queue: Promise<unknown> = Promise.resolve();

function inOrder<T>(step: () => Promise<T>): Promise<T> {
    const run = queue.then(step);
    queue = run.catch(() => undefined);
    return run;
}

export function readUnsent(pcId: string): Promise<UnsentMessages> {
    return inOrder(async () => {
        let raw: string | null;
        try {
            raw = await AsyncStorage.getItem(keyOf(pcId));
        } catch (err) {
            console.warn('Could not read the unsent messages kept on this phone', err);
            return EMPTY;
        }
        if (!raw) return EMPTY;
        try {
            const saved: unknown = JSON.parse(raw);
            if (isRecord(saved)) return { undecided: isRecord(saved.undecided) ? saved.undecided : {}, held: isRecord(saved.held) ? saved.held : {}, newChat: saved.newChat, box: typeof saved.box === 'string' ? saved.box : undefined, boxMode: saved.boxMode };
        } catch {
            // The parser's own message can quote the text, so it stays out of the log.
        }
        console.warn('The unsent messages kept on this phone are unreadable; starting over');
        return EMPTY;
    });
}

/** Nothing from the demo is kept for a PC. */
export function writeUnsent(pcId: string, unsent: UnsentMessages): void {
    if (inDemo()) return;
    const empty = Object.keys(unsent.undecided).length === 0 && Object.keys(unsent.held).length === 0 && !unsent.box;
    inOrder(() => (empty ? AsyncStorage.removeItem(keyOf(pcId)) : AsyncStorage.setItem(keyOf(pcId), JSON.stringify(unsent)))).catch((err: unknown) =>
        console.warn('Could not keep the unsent messages for the next launch', err),
    );
}

/** Drops a forgotten PC's unsent messages; resolves once they are gone. */
export function clearUnsent(pcId: string): Promise<void> {
    return inOrder(() => AsyncStorage.removeItem(keyOf(pcId)));
}
