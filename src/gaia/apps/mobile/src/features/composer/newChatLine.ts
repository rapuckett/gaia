// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

interface NewChatLine {
    /** One entry for each new chat being made now, by either start page or the host. */
    making: readonly symbol[];
    /** The start page whose switches the waiting messages took. */
    writer: string | null;
    /** How often each start page's switches went out with a chat. */
    usedUp: Readonly<Record<string, number>>;
}

export const useNewChatLine = create<NewChatLine>(() => ({ making: [], writer: null, usedUp: {} }));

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

/** Another PC: nothing is made or waits there yet. */
export function forgetNewChatLine(): void {
    useNewChatLine.setState({ making: [], writer: null });
}
