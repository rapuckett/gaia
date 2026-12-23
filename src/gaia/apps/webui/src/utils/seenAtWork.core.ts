// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Chats seen at work in this app session: only they smile when they finish, not every unread chat at launch. */
const seen = new Set<string>();

/** Records a chat's status: running marks it seen at work; failed or stopped forgets it. */
export function noteRowStatus(id: string, status: string): void {
    if (status === 'running') seen.add(id);
    else if (status === 'failed' || status === 'stopped') seen.delete(id);
}

export const wasSeenAtWork = (id: string): boolean => seen.has(id);

/** The smile has played: the chat is a plain ready row from now on. */
export const smiled = (id: string): void => {
    seen.delete(id);
};
