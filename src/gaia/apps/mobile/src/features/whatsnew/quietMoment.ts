// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ChatTurn } from '@/state/chatStreams';

/** How long everything must stay quiet before What's new opens (the PC waits 5 s after launch too). */
export const QUIET_MS = 5_000;

export interface QuietInputs {
    pathname: string;
    composerFocused: boolean;
    composerHasText: boolean;
    keyboardUp: boolean;
    drawerOpen: boolean;
    /** A sheet is on screen or waiting; menus are sheets too. */
    sheetUp: boolean;
    turns: Readonly<Record<string, ChatTurn>>;
    voiceOpen: boolean;
    dictating: boolean;
    micPrompt: boolean;
    viewerOpen: boolean;
    openedFromOutside: boolean;
}

/** The screens where a sheet is welcome: a chat or the new-chat home. */
export function isChatScreen(pathname: string): boolean {
    return pathname === '/' || pathname === '/new' || pathname.startsWith('/chat/');
}

function busyTurn(turn: ChatTurn): boolean {
    return turn.status !== 'idle' || turn.pendingPermission !== null || turn.pendingQuestion !== null;
}

/** True while the person is idle: all of Design's conditions hold at once. */
export function isQuietNow(i: QuietInputs): boolean {
    return (
        isChatScreen(i.pathname) &&
        !i.composerFocused &&
        !i.composerHasText &&
        !i.keyboardUp &&
        !i.drawerOpen &&
        !i.voiceOpen &&
        !i.dictating &&
        !i.micPrompt &&
        !i.viewerOpen &&
        !i.sheetUp &&
        !i.openedFromOutside &&
        !Object.values(i.turns).some(busyTurn)
    );
}
