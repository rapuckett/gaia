// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCreateSession, useGaiaClient } from '@/data';
import { useComposerQueue } from '@/features/composer';
import { adoptWaiting } from '@/features/composer/composerQueue';
import { setNewChatChoices, useNewChatSwitches } from '@/features/composer/newChatChoices';
import { useResearchStore } from '@/state/research';

import { createNewChat } from './createNewChat';
import type { NewChatDeps } from './useNewChat';

/** How the start pages, and the host behind the other screens, make the new chat and send what waits for it. */
export function useNewChatSender(privateApplies = true): Omit<NewChatDeps, 'carryDraft'> {
    const client = useGaiaClient();
    const createSession = useCreateSession();
    const queue = useComposerQueue(null);
    return {
        createSession: () => createNewChat(client, createSession.mutateAsync, () => privateApplies && useNewChatSwitches.getState().private),
        placed: setNewChatChoices,
        deliver: (sessionId, text) => {
            useResearchStore.getState().adoptDraft(sessionId, text);
            return queue.deliver(sessionId, text);
        },
        flush: (sessionId) => {
            adoptWaiting(sessionId);
            return queue.flush(sessionId);
        },
        queueHeld: queue.queueHeld,
        takeHeld: () => queue.takeHeld().map((item) => item.text),
    };
}
