// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import { appStorage, settleOn, storageSide } from '@/state/appStorage';

const KEY = 'gaia:new-chat-room';

/** How tall everything under the new chat's greeting was when it was last complete, and the text size, width and language it was measured at. */
interface Room {
    height: number;
    layout: string;
}

/** Kept for that space from the first frame, so the greeting stays put while the PC's parts come in. */
export const useNewChatRoomStore = create<{ room: Room | null }>(() => ({ room: null }));

/** Read once at launch, so it is there before the first screen shows. */
export async function loadNewChatRoom(): Promise<void> {
    const side = storageSide();
    try {
        const saved = JSON.parse((await side.getItem(KEY)) ?? 'null') as Partial<Room> | null;
        if (typeof saved?.height !== 'number' || typeof saved.layout !== 'string') return;
        const room = { height: saved.height, layout: saved.layout };
        settleOn(side, () => useNewChatRoomStore.setState((now) => ({ room: now.room ?? room })));
    } catch (err) {
        console.warn('Could not read the new chat screen height', err);
    }
}

export function saveNewChatRoom(room: Room): void {
    const known = useNewChatRoomStore.getState().room;
    if (known?.height === room.height && known.layout === room.layout) return;
    useNewChatRoomStore.setState({ room });
    appStorage.setItem(KEY, JSON.stringify(room)).catch((err: unknown) => console.warn('Could not save the new chat screen height', err));
}
