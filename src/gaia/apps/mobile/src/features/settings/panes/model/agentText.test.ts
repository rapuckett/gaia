// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { GaiaApiError } from '@/api/errors';
import { translator } from '@/i18n/useT';

import { busyChats, downloadRefusal, failureLine } from './agentText';

const t = translator('en');
const refused = (reason: string, body: Record<string, unknown> = {}) => new GaiaApiError(409, 'x', undefined, undefined, { reason, ...body });

describe('agent refusals by code', () => {
    it('words a busy terminal window in our own words', () => {
        const line = failureLine('setup.agent.saveFailed', refused('agent_switch_terminal_busy'), t);
        expect(line.text).toContain('GAIA is answering in a terminal window');
    });

    it('words a busy chat in our own words and names the chats', () => {
        const err = refused('agent_switch_chat_busy', { chats: [{ id: 'c1', title: 'Plan', waiting: false }] });
        expect(failureLine('setup.agent.saveFailed', err, t).text).toContain('switching agents now would cut that answer off');
        expect(busyChats(err)).toEqual([{ id: 'c1', title: 'Plan', waiting: false }]);
    });

    it('says chats waiting on the person are waiting, by count', () => {
        const err = refused('agent_switch_chat_busy', { chats: [{ id: 'c1', title: 'A', waiting: true }, { id: 'c2', title: 'B', waiting: true }] });
        expect(failureLine('setup.agent.saveFailed', err, t).text).toContain('2 chats are waiting for your answer');
    });

    it('maps an update or download refusal to its key', () => {
        expect(downloadRefusal(refused('gaiacpp_update_chat_busy'))).toBe('setup.agent.refused.updateChatBusy');
        expect(downloadRefusal(refused('gaiacpp_update_chat_busy'), false)).toBe('mobileApp.agent.refused.updateChatBusy');
        expect(downloadRefusal(refused('something_else'))).toBeUndefined();
    });
});
