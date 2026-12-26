// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** GAIA's fixed notes read in the UI's language, however they reach the card. */

import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { stripIsolates } from '../../i18n/registry';
import { useChatStore } from '../../stores/chatStore';
import { useNotificationStore } from '../../stores/notificationStore';

const originalRespond = useNotificationStore.getState().respondToPermission;
beforeEach(() => {
    useChatStore.getState().setLocale('ar');
    useNotificationStore.setState({ notifications: [], respondToPermission: vi.fn().mockResolvedValue(undefined) });
});
afterEach(() => {
    useChatStore.getState().setLocale('en');
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

function show(fields: Record<string, unknown>) {
    useNotificationStore.getState().addNotification({
        id: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1', agentName: 'GAIA', title: 'Allow?', message: '',
        timestamp: 1, read: false, dismissed: false, priority: 'high', ...fields,
    } as Parameters<ReturnType<typeof useNotificationStore.getState>['addNotification']>[0]);
    render(<PermissionPrompt sessionId="chat-1" />);
    return screen.getByRole('alertdialog');
}

const ANY_CODE = 'Can run any code, with your permissions.';
const ANY_CODE_AR = 'يمكنه تشغيل أي برنامج بصلاحياتك.';

describe('a card in Arabic', () => {
    it('says a note sent with the call', () => {
        const card = show({ tool: 'run_shell_command', toolArgs: { command: 'python3 build.py', _risk_note: ANY_CODE } });
        expect(stripIsolates(card.textContent!)).toContain(`${ANY_CODE_AR} (${ANY_CODE})`);
        expect(card.textContent!.split(ANY_CODE)).toHaveLength(2);
    });

    it('says a note at the end of a command given as a summary', () => {
        const card = show({ tool: 'run_shell_command', summary: `python3 build.py\nin /Users/ada\n${ANY_CODE}` });
        expect(stripIsolates(card.textContent!)).toContain(`${ANY_CODE_AR} (${ANY_CODE})`);
        expect(card.textContent!.split(ANY_CODE)).toHaveLength(2);
    });

    it("says a tool's note at the end of its summary", () => {
        const card = show({ tool: 'take_screenshot', summary: 'Take a screenshot?\nCaptures everything on your screens, on every monitor.' });
        expect(stripIsolates(card.textContent!)).toMatch(/يلتقط كل ما على شاشاتك.*\(Captures everything[^)]*\)/);
        expect(card.textContent!.split('Captures everything')).toHaveLength(2);
    });

    it('shows any other note as it was written', () => {
        const note = `${ANY_CODE} Reaches 10.0.0.5 on the local network.`;
        expect(show({ tool: 'run_shell_command', toolArgs: { command: 'python3 build.py', _risk_note: note } })).toHaveTextContent(note);
    });
});
