// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { IDLE_TURN, useChatStreamStore, type ChatStreamStatus, type ChatTurn } from './chatStreams';

/** The chat's whole live turn: it changes with every token, so only the live tail reads it. */
export function useChatTurn(sessionId: string): ChatTurn {
    return useChatStreamStore((state) => state.turns[sessionId] ?? IDLE_TURN);
}

/** Only the turn's status: a token leaves it alone. */
export function useChatStatus(sessionId: string): ChatStreamStatus {
    return useChatStreamStore((state) => state.turns[sessionId]?.status ?? 'idle');
}

/** Try again was tapped and is still finding out what to do. */
export function useIsRetrying(sessionId: string): boolean {
    return useChatStreamStore((state) => !!state.retrying[sessionId]);
}

/** Why the last send or stream failed. */
export function useChatError(sessionId: string): ChatTurn['error'] {
    return useChatStreamStore((state) => (state.turns[sessionId] ?? IDLE_TURN).error);
}

/** The turn's activity events; the array only changes when an event arrives, not on a token. */
export function useChatEvents(sessionId: string): ChatTurn['events'] {
    return useChatStreamStore((state) => (state.turns[sessionId] ?? IDLE_TURN).events);
}
