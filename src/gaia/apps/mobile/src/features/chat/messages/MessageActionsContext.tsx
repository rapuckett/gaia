// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext } from 'react';

/** What a bubble needs from the chat's live turn; changes only when a turn starts or ends. */
export interface MessageActionsValue {
    /**
     * Sends text, asking the saved question `replaceFrom` again when given: it and what follows
     * stay until the new answer is in. Text that can't go waits in the chat's queue.
     */
    send(text: string, replaceFrom?: number): boolean;
    /** Asks the latest question again; replaces the saved reply with this id. */
    retry?(replyId: number | null): Promise<boolean>;
    busy: boolean;
    /** A chat made by a retired agent: Edit, Resend and Retry with another model are withheld. */
    readOnly?: boolean;
    /** The chat's agent isn't known yet, so nothing may be asked again. */
    loading?: boolean;
}

const IDLE: MessageActionsValue = { send: () => false, busy: false };

export const MessageActionsContext = createContext<MessageActionsValue>(IDLE);

export function useMessageActionsContext(): MessageActionsValue {
    return useContext(MessageActionsContext);
}
