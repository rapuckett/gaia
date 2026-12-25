// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useAppActivity } from '@/state/appActivity';

let typingIn: string | null = null;

/** Call before a new chat's page gives way to its chat: the cursor, if it is in the message box, goes along and the keyboard stays up. */
export function carryCursorTo(chat: string): void {
    typingIn = useAppActivity.getState().composerFocused ? chat : null;
}

/** Whether the cursor is on its way to this chat; asking changes nothing. */
export function cursorComesTo(chat: string): boolean {
    return typingIn === chat;
}

/** Whether the cursor was carried to this chat; true once. */
export function takeCursor(chat: string): boolean {
    if (typingIn !== chat) return false;
    typingIn = null;
    return true;
}
