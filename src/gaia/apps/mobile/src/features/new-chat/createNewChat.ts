// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { CreateSessionRequest, GaiaClient, Session } from '@/api/client.types';
import { GaiaConfigError, GaiaError } from '@/api/errors';
import { readNewChatChoices, type NewChatChoices, type NewChatSwitches } from '@/features/composer/newChatChoices';
import { useConnectionStore } from '@/state/connection';

export interface MadeChat {
    session: Session;
    /** The choices it has. */
    given: NewChatChoices;
}

/**
 * Makes the chat the first message goes to, as the person chose it: its switches are all in force before anything is
 * sent, a change made meanwhile included. Null when another PC was picked meanwhile; rejects when the chat isn't as chosen.
 */
export async function createNewChat(client: GaiaClient | null, create: (request: CreateSessionRequest) => Promise<Session>, read: () => NewChatSwitches): Promise<MadeChat | null> {
    if (!client) throw new GaiaConfigError('mobileApp.error.noConnection');
    const pcId = () => useConnectionStore.getState().connection?.pcId;
    const pc = pcId();
    const { documents, folder } = readNewChatChoices();
    const session = await create({ document_ids: documents, private: read().private, folders: folder ? [folder] : [] });
    let mode: NewChatSwitches['mode'] = 'ask';
    let internet = true;
    while (pcId() === pc) {
        const want = read();
        if (want.mode !== mode) await client.setPermissionMode(session.id, (mode = want.mode));
        else if (want.internet !== internet) await client.setInternet(session.id, (internet = want.internet));
        else if (want.private && session.private !== true) throw new GaiaError('mobileApp.newChat.notPrivate');
        else return { session, given: { private: want.private, internet, mode, documents, folder } };
    }
    return null;
}
