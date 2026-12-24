// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef } from 'react';

import { useCreateSession, useGaiaClient } from '@/data';
import { useComposerQueue } from '@/features/composer';
import { adoptWaiting, NEW_CHAT, useComposerQueueStore } from '@/features/composer/composerQueue';
import { DEFAULT_SWITCHES, sameSwitches, useNewChatSwitches, type NewChatChoices, type NewChatSwitches } from '@/features/composer/newChatChoices';
import { writerIsDone } from '@/features/composer/newChatLine';
import { useNextChatFolder } from '@/features/composer/nextChatFolder';
import { useNextChatDocs } from '@/features/documents';
import { useResearchStore } from '@/state/research';

import { createNewChat } from './createNewChat';
import type { NewChatDeps } from './useNewChat';

/** The chat has its first message: what still waits follows it, and the choices it was given are used up. */
function settleChoices(sessionId: string, given: NewChatChoices): void {
    const waiting = (useComposerQueueStore.getState().byChat[NEW_CHAT] ?? []).length > 0;
    // Messages written on the other start page under other switches wait for a chat of their own.
    if (!waiting || sameSwitches(given, useNewChatSwitches.getState())) {
        adoptWaiting(sessionId);
        useNewChatSwitches.setState(DEFAULT_SWITCHES);
        writerIsDone();
    }
    // Anything picked while the chat was being made is for the next one.
    useNextChatDocs.setState((s) => ({ ids: s.ids.filter((id) => !given.documents.includes(id)) }));
    if (useNextChatFolder.getState().path === given.folder) useNextChatFolder.getState().set(null);
}

/** How the start pages, and the host behind the other screens, make the new chat and send what waits for it. */
export function useNewChatSender(begin: () => () => NewChatSwitches = () => useNewChatSwitches.getState): Omit<NewChatDeps, 'carryDraft'> {
    const client = useGaiaClient();
    const createSession = useCreateSession();
    const queue = useComposerQueue(null);
    const given = useRef(new Map<string, NewChatChoices>());
    return {
        createSession: async () => {
            const made = await createNewChat(client, createSession.mutateAsync, begin());
            if (made) given.current.set(made.session.id, made.given);
            return made && made.session;
        },
        deliver: (sessionId, text) => {
            useResearchStore.getState().adoptDraft(sessionId, text);
            return queue.deliver(sessionId, text);
        },
        flush: (sessionId) => {
            const choices = given.current.get(sessionId);
            given.current.delete(sessionId);
            if (choices) settleChoices(sessionId, choices);
            return queue.flush(sessionId);
        },
        queueHeld: queue.queueHeld,
        takeHeld: () => queue.takeHeld().map((item) => item.text),
    };
}
