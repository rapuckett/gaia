// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

import { inDemo } from './demo';

// webui's key for the unsent new-chat text (utils/savedDraft.ts), one per paired PC so text typed for one never shows in another's chat.
const newChatDraftKey = (pcId: string) => `gaia:draft:new-chat:${pcId}`;

export interface NewChatDraft {
    /** '' when there is none. */
    text: string;
    /** The permission mode picked or sent with it, null or missing when there was none; the reader checks it. */
    mode?: unknown;
}

const EMPTY: NewChatDraft = { text: '' };

function parseDraft(saved: string | null): NewChatDraft {
    if (!saved) return EMPTY;
    try {
        const draft = JSON.parse(saved) as Partial<NewChatDraft> | null;
        if (draft && typeof draft === 'object' && typeof draft.text === 'string' && 'mode' in draft) return { text: draft.text, mode: draft.mode };
    } catch {
        // An older app saved the bare text.
    }
    return { text: saved };
}

/** The new-chat text that was typed but never sent for this PC; no text when there is none or no PC is in use. */
export async function readNewChatDraft(pcId: string | null | undefined): Promise<NewChatDraft> {
    if (!pcId) return EMPTY;
    try {
        return parseDraft(await AsyncStorage.getItem(newChatDraftKey(pcId)));
    } catch (err) {
        console.warn('Could not read the unsent new-chat draft', err);
        return EMPTY;
    }
}

/** Keeps `text`, and the mode it goes with, for this PC's next launch; empty text forgets both. Nothing is saved without a PC or from the demo. */
export function writeNewChatDraft(pcId: string | null | undefined, text: string, mode: string | null = null): void {
    if (!pcId || inDemo()) return;
    const saving = text ? AsyncStorage.setItem(newChatDraftKey(pcId), JSON.stringify({ text, mode })) : AsyncStorage.removeItem(newChatDraftKey(pcId));
    saving.catch((err: unknown) => console.warn('Could not save the unsent new-chat draft', err));
}

/** Drops a forgotten PC's draft; resolves once it is gone. */
export function clearNewChatDraft(pcId: string): Promise<void> {
    return AsyncStorage.removeItem(newChatDraftKey(pcId));
}
