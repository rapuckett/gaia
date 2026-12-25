// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';

import { pcOf, useConnectionStore } from '@/state/connection';
import { useInDemo } from '@/state/demo';

/** The chat the chat page is on and whose it is: its PC's, or the demo's. Kept outside the page, whose address outlives a change of PC. */
let opened: { chat: string; owner: string } | null = null;

/** A chat its PC doesn't have: another one may. */
export function forgetOpenedChat(): void {
    opened = null;
}

/** Whether this chat was opened on another PC than the one in use, which can't be asked for it. */
export function useChatOfAnotherPc(chat: string): boolean {
    const demo = useInDemo();
    const pc = useConnectionStore((s) => pcOf(s.connection));
    const owner = demo ? 'demo' : pc;
    useEffect(() => {
        if (owner && opened?.chat !== chat) opened = { chat, owner };
    }, [chat, owner]);
    return !!owner && opened?.chat === chat && opened.owner !== owner;
}
