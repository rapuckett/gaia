// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import { currentOwner } from './owner';

export interface Attachment {
    id: string;
    name: string;
    uri: string;
    blob?: Blob;
    isImage: boolean;
    isMedia: boolean;
    /** Name, size and modified time: the same file picked again has the same key. */
    key: string;
    status: 'uploading' | 'uploaded' | 'failed';
    /** Percent sent, 0 to 100; unset until the transport first reports it. */
    progress?: number;
    serverUrl?: string;
    error?: string;
}

/** Files attached and not sent, by message box, so they stay with their chat while another one shows. In memory only. */
export const useAttachmentStore = create<{ byBox: Readonly<Record<string, Attachment[]>> }>(() => ({ byBox: {} }));

const NONE: Attachment[] = [];
const uploads = new Map<string, AbortController>();

/** One chat's message box on one PC. */
export const boxOf = (owner: string | null, chat: string) => JSON.stringify([owner, chat]);

export const attachedIn = (box: string) => useAttachmentStore.getState().byBox[box] ?? NONE;

export const useAttachedIn = (box: string) => useAttachmentStore((s) => s.byBox[box] ?? NONE);

/** A web paste's object URL lives until its chip goes. */
export function releasePasted(file: { uri: string; blob?: Blob }): void {
    if (file.blob) URL.revokeObjectURL(file.uri);
}

/** Ends what a chip that is gone still holds: its upload and its object URL. */
function letGo(gone: Attachment[]): void {
    for (const a of gone) {
        uploads.get(a.id)?.abort();
        uploads.delete(a.id);
        releasePasted(a);
    }
}

export function changeAttached(box: string, edit: (items: Attachment[]) => Attachment[]): void {
    const before = attachedIn(box);
    const after = edit(before);
    if (after === before) return;
    useAttachmentStore.setState(({ byBox }) => {
        const { [box]: _was, ...others } = byBox;
        return { byBox: after.length ? { ...others, [box]: after } : others };
    });
    letGo(before.filter((a) => !after.some((b) => b.id === a.id)));
}

/** An upload under way for this chip; it ends when the chip goes, whatever is on screen. */
export function beginUpload(id: string): AbortController {
    const controller = new AbortController();
    uploads.set(id, controller);
    return controller;
}

export function endUpload(id: string, controller: AbortController): void {
    if (uploads.get(id) === controller) uploads.delete(id);
}

export const dropAttached = (box: string) => changeAttached(box, () => NONE);

/** The chat is gone from the PC in use. */
export const dropChatAttached = (chat: string) => dropAttached(boxOf(currentOwner(), chat));

/** Another PC, or the demo on either side, gets none of these. */
export function dropAllAttached(): void {
    const all = Object.values(useAttachmentStore.getState().byBox).flat();
    useAttachmentStore.setState(useAttachmentStore.getInitialState(), true);
    letGo(all);
}
