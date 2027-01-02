// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

import { inDemo } from './demo';

// The unsent new-chat text, one per paired PC so text typed for one never shows in another's chat.
const newChatDraftKey = (pcId: string) => `gaia:draft:new-chat-v2:${pcId}`;

// Text that is not for storage, kept only while the app runs.
const offDisk = new Map<string, string>();

/** Whether the text kept for this PC is held in memory only. */
export const newChatDraftOffDisk = (pcId: string): boolean => offDisk.has(pcId);

/** The new-chat text that was typed but never sent for this PC; '' when there is none or no PC is in use. */
export async function readNewChatDraft(pcId: string | null | undefined): Promise<string> {
    if (!pcId) return '';
    const held = offDisk.get(pcId);
    if (held !== undefined) return held;
    try {
        return (await AsyncStorage.getItem(newChatDraftKey(pcId))) ?? '';
    } catch (err) {
        console.warn('Could not read the unsent new-chat draft', err);
        return '';
    }
}

/** Keeps `text` for this PC's next launch, or with `memoryOnly` only while the app runs; empty text forgets it. Nothing is saved without a PC or from the demo. */
export function writeNewChatDraft(pcId: string | null | undefined, text: string, memoryOnly = false): void {
    if (!pcId || inDemo()) return;
    if (memoryOnly && text) offDisk.set(pcId, text);
    else offDisk.delete(pcId);
    const saving = text && !memoryOnly ? AsyncStorage.setItem(newChatDraftKey(pcId), text) : AsyncStorage.removeItem(newChatDraftKey(pcId));
    saving.catch((err: unknown) => console.warn('Could not save the unsent new-chat draft', err));
}

/** Drops a forgotten PC's draft; resolves once it is gone. */
export function clearNewChatDraft(pcId: string): Promise<void> {
    offDisk.delete(pcId);
    return AsyncStorage.multiRemove([newChatDraftKey(pcId), `gaia:draft:new-chat:${pcId}`]);
}
