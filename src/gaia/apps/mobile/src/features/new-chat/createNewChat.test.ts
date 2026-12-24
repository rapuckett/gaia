// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { DefaultPermissionMode, PermissionMode } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { DEFAULT_SWITCHES } from '@/features/composer/newChatChoices';

import { createNewChat } from './createNewChat';

function setup(defaultPermissionMode: DefaultPermissionMode) {
    const client = createFakeClient({ defaultPermissionMode });
    const writes = jest.spyOn(client, 'setPermissionMode');
    const make = (mode: PermissionMode) => createNewChat(client, (request) => client.createSession(request), () => ({ ...DEFAULT_SWITCHES, mode }));
    return { client, writes, make };
}

describe('createNewChat', () => {
    it.each([
        ['ask', 'auto', 1],
        ['ask', 'full_access', 1],
        ['auto', 'full_access', 1],
        ['full_access', 'ask', 1],
        ['ask', 'ask', 0],
        ['full_access', 'full_access', 0],
    ] as const)('makes a chat that runs in %s when the PC starts chats in %s, with %i change', async (shown, starts, changes) => {
        const { client, writes, make } = setup(starts);
        const made = await make(shown);
        expect((await client.getPermissions(made!.session.id)).mode).toBe(shown);
        expect(writes).toHaveBeenCalledTimes(changes);
    });

    it.each(['getPermissions', 'setPermissionMode'] as const)('gives no chat to send to when %s fails', async (call) => {
        const { client, make } = setup('full_access');
        jest.spyOn(client, call).mockRejectedValue(new GaiaApiError(500, 'database is locked'));
        await expect(make('ask')).rejects.toThrow('database is locked');
    });
});
