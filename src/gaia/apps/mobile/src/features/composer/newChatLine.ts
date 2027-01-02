// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import type { PermissionMode } from '@/api/client.types';

interface NewChatLine {
    /** One entry for each new chat being made now, by either start page or the host. */
    making: readonly symbol[];
    /** The start page whose switches the waiting messages took. */
    writer: string | null;
    /** How often each start page's switches went out with a chat. */
    usedUp: Readonly<Record<string, number>>;
    /** The mode that comes with texts on their way back to the box; null when they bring none. */
    returnedMode: PermissionMode | null;
}

export const useNewChatLine = create<NewChatLine>(() => ({ making: [], writer: null, usedUp: {}, returnedMode: null }));

export const isMakingNewChat = () => useNewChatLine.getState().making.length > 0;

/** While one is being made nothing in line starts another: it may belong to that chat. Returns the end, which must always be called. */
export function startMaking(): () => void {
    const mine = Symbol('new chat');
    useNewChatLine.setState((s) => ({ making: [...s.making, mine] }));
    return () => useNewChatLine.setState((s) => ({ making: s.making.filter((m) => m !== mine) }));
}

/** The chat has the waiting messages: their writer's page starts afresh. */
export function writerIsDone(): void {
    useNewChatLine.setState(({ writer, usedUp }) => (writer === null ? {} : { writer: null, usedUp: { ...usedUp, [writer]: (usedUp[writer] ?? 0) + 1 } }));
}

/** The mode returned texts were written with, once: for the page whose box takes them. */
export function takeReturnedMode(): PermissionMode | null {
    const { returnedMode } = useNewChatLine.getState();
    if (returnedMode !== null) useNewChatLine.setState({ returnedMode: null });
    return returnedMode;
}

/** Another PC: nothing is made or waits there yet. */
export function forgetNewChatLine(): void {
    useNewChatLine.setState({ making: [], writer: null, returnedMode: null });
}
