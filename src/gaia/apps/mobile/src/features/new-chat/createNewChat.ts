// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { CreateSessionRequest, GaiaClient, Session } from '@/api/client.types';
import { GaiaConfigError, GaiaError } from '@/api/errors';
import { readNewChatChoices, type NewChatChoices, type NewChatSwitches } from '@/features/composer/newChatChoices';
import { sameSide } from '@/state/appStorage';
import { useConnectionStore } from '@/state/connection';

export interface MadeChat {
    session: Session;
    /** The choices it has. */
    given: NewChatChoices;
}

/**
 * Makes the chat the first message goes to, as the person chose it: its switches are all in force before anything is
 * sent, a change made meanwhile included. Null when another PC was picked, or the demo left, meanwhile; rejects when the chat isn't as chosen.
 */
export async function createNewChat(client: GaiaClient | null, create: (request: CreateSessionRequest) => Promise<Session>, read: () => NewChatSwitches): Promise<MadeChat | null> {
    if (!client) throw new GaiaConfigError('mobileApp.error.noConnection');
    const pcId = () => useConnectionStore.getState().connection?.pcId;
    const pc = pcId();
    const side = sameSide();
    const here = () => side() && pcId() === pc;
    const { documents, folder } = readNewChatChoices();
    let session: Session;
    try {
        session = await create({ document_ids: documents, private: read().private, folders: folder ? [folder] : [] });
    } catch (error) {
        // A failure would put the message back beside another PC's, or the demo's.
        if (!here()) return null;
        throw error;
    }
    if (!here()) return null;
    // The PC starts a chat in its own default mode, whatever this page shows. Read first: the PC lists every change a phone makes.
    let { mode } = await client.getPermissions(session.id);
    let internet = true;
    while (here()) {
        const want = read();
        if (want.mode !== mode) await client.setPermissionMode(session.id, (mode = want.mode));
        else if (want.internet !== internet) await client.setInternet(session.id, (internet = want.internet));
        else if (want.private && session.private !== true) throw new GaiaError('mobileApp.newChat.notPrivate');
        else return { session, given: { private: want.private, internet, mode, documents, folder } };
    }
    return null;
}
