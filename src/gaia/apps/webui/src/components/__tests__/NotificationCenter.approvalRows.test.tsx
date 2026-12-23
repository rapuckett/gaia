// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A notification row offers Allow only when it shows all of what Allow would allow. */

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../NotificationCenter';
import { useNotificationStore, PATH_ACCESS_TOOL, PROJECT_TRUST_TOOL } from '../../stores/notificationStore';
import { ROW_TARGET_CHARS, rowShowsWholeRequest } from '../../utils/permissionPrompts.core';
import type { GaiaNotification } from '../../types/agent';

const request = (over: Partial<GaiaNotification>): GaiaNotification => ({
    id: 'p-1', type: 'permission_request', agentId: 's1', sessionId: 's1', agentName: 'GAIA', title: '', message: '',
    timestamp: Date.now(), read: false, dismissed: false, priority: 'high', confirmId: 'p-1',
    ...over,
});

const shown = (n: GaiaNotification, onOpenChat = vi.fn()) => {
    useNotificationStore.setState({ notifications: [n], typeFilter: null });
    render(<NotificationCenter onClose={vi.fn()} onOpenChat={onOpenChat} />);
    return {
        allow: screen.queryByRole('button', { name: /^Allow/ }),
        open: screen.queryByRole('button', { name: 'Open chat' }),
        deny: screen.queryByRole('button', { name: 'Deny' }),
        onOpenChat,
    };
};

beforeEach(() => useNotificationStore.setState({ notifications: [], typeFilter: null }));

describe('rows that show the whole request keep Allow', () => {
    for (const [kind, path] of [['file', '/home/you/notes/report.md'], ['folder', 'C:\\Users\\you\\Reports'], [undefined, '/home/you/new-folder']] as const) {
        it(`a request for one ${kind ?? 'new'} path names it in full and offers Allow for this chat`, () => {
            const { allow, open, deny } = shown(request({ tool: PATH_ACCESS_TOOL, toolArgs: { path, ...(kind ? { kind } : {}) } }));
            expect(allow).toHaveTextContent('Allow for this chat');
            expect(open).toBeNull();
            expect(deny).toBeTruthy();
            const message = document.querySelector('.notification-message')!;
            expect(message).toHaveClass('is-whole');
            expect(message.textContent).toContain(path);
        });
    }

    it('a follow-up path request also names the path in full', () => {
        const n = request({ tool: PATH_ACCESS_TOOL, toolArgs: { path: '/data/in.csv', kind: 'file' }, pathFollowUp: true });
        expect(rowShowsWholeRequest(n)).toBe(true);
    });
});

describe('rows that cannot show the whole request send the person to the chat', () => {
    const cases: Array<[string, Partial<GaiaNotification>]> = [
        ['a shell command', { tool: 'run_shell_command', toolLabel: 'running a command', toolArgs: { command: 'rm -rf ~/build && make' } }],
        ['a relayed command with only a summary', { tool: 'run_shell_command', summary: 'ls -la\nin /tmp' }],
        ['Python code', { tool: 'run_python', toolLabel: 'running Python', toolArgs: { code: 'print(1)' } }],
        ['a Python file', { tool: 'execute_python_file', toolLabel: 'running python file', toolArgs: { file_path: '/x/run.py' } }],
        ['a file write', { tool: 'write_file', toolLabel: 'writing file', toolArgs: { file_path: '/x/a.txt', content: 'hi' } }],
        ['a file edit', { tool: 'edit_file', toolLabel: 'editing file', toolArgs: { file_path: '/x/a.txt', old_string: 'a', new_string: 'b' } }],
        ['several new files', { tool: 'write_files', toolArgs: { folder: '/x', files: [{ path: '/x/a.txt', content: 'a' }, { path: '/x/b.txt', content: 'b' }] } }],
        ['a web page read', { tool: 'fetch_page', toolLabel: 'reading a page', toolArgs: { url: 'https://example.com/a' } }],
        ['an email', { tool: 'send_now', toolLabel: 'sending email', summary: 'From: a@x\nTo: b@y\n\nHi' }],
        ['a tool with no label', { tool: 'mcp__server__do_thing', toolArgs: { thing: 'x' } }],
        ['an email sent from a draft', { tool: 'send-email/send_draft', toolArgs: { _exact_text: 'To: a@x, b@y\nCc: c@z\nBcc: d@w\nSubject: Hi\n\nBody' } }],
        ['an email sent now', { tool: 'send-email/send_now', toolArgs: { _exact_text: 'To: a@x\nSubject: Hi\n\nBody' } }],
        ['a reply to everyone', { tool: 'send-email/reply_to_message', toolArgs: { _exact_text: 'To: a@x\nCc: b@y\nSubject: Re: Hi\n\nOK' } }],
        ['a forward', { tool: 'send-email/forward_message', toolArgs: { _exact_text: 'To: a@x\nSubject: Fwd: Hi\n\nFYI' } }],
        ['a new calendar event that invites people', { tool: 'calendar/create_calendar_event', toolArgs: { title: 'Sync', start: '2026-12-24T10:00', notify_attendees: ['a@x', 'b@y'] } }],
        ['a calendar change that emails attendees', { tool: 'calendar/update_calendar_event', toolArgs: { expected_title: 'Sync', expected_start: '2026-12-24T10:00', new_start: '2026-12-24T11:00', notify_attendees: ['a@x'] } }],
        ['a cancelled event that tells attendees', { tool: 'calendar/cancel_calendar_event', toolArgs: { expected_title: 'Sync', expected_start: '2026-12-24T10:00', notify_attendees: ['a@x'] } }],
        ['a message posted by a connector', { tool: 'mcp__slack__post_message', toolArgs: { channel: '#team', text: 'Hi all' } }],
        ["a folder's instructions", { tool: PROJECT_TRUST_TOOL, toolArgs: { path: '/repo' } }],
        ['several files to read', { tool: PATH_ACCESS_TOOL, toolArgs: { kind: 'files', paths: ['/a/1.txt', '/a/2.txt'] } }],
        ['a file the user removed (named by its last part only)', { tool: PATH_ACCESS_TOOL, toolArgs: { path: '/a/b/c.txt', kind: 'file', removed: true } }],
        ['a path request naming no path', { tool: PATH_ACCESS_TOOL, toolArgs: {} }],
        ['a path too long for a row', { tool: PATH_ACCESS_TOOL, toolArgs: { path: `/${'d/'.repeat(ROW_TARGET_CHARS)}x`, kind: 'file' } }],
        ['a re-run of a declined call', { tool: PATH_ACCESS_TOOL, toolArgs: { path: '/a.txt', kind: 'file' }, rerunQuestion: 'You declined this before. Allow it now?' }],
    ];
    for (const [name, over] of cases) {
        it(`${name}: no Allow or Always, only Open chat and Deny`, () => {
            const { allow, open, deny } = shown(request(over));
            expect(allow).toBeNull();
            expect(screen.queryByRole('button', { name: /Always/ })).toBeNull();
            expect(open).toBeTruthy();
            expect(deny).toBeTruthy();
        });
    }

    it('a command notification has no Allow button', () => {
        const { allow } = shown(request({ tool: 'run_shell_command', toolArgs: { command: 'ls' } }));
        expect(allow).toBeNull();
        expect(screen.getByText('Run this command?')).toBeTruthy();
    });

    it('Open chat opens the chat the request came from and marks the row read', () => {
        const { open, onOpenChat } = shown(request({ tool: 'run_shell_command', toolArgs: { command: 'ls' } }));
        fireEvent.click(open!);
        expect(onOpenChat).toHaveBeenCalledExactlyOnceWith('s1');
        expect(useNotificationStore.getState().notifications[0].read).toBe(true);
        expect(useNotificationStore.getState().notifications[0].response).toBeUndefined();
    });

    it('a request with no chat to open offers only Deny', () => {
        const { allow, open, deny } = shown(request({ sessionId: undefined, tool: 'run_shell_command', toolArgs: { command: 'ls' } }));
        expect(allow).toBeNull();
        expect(open).toBeNull();
        expect(deny).toBeTruthy();
    });
});

describe('a request the PC cut short', () => {
    it('offers no Allow even for a path, says why, and keeps Deny', () => {
        const { allow, deny } = shown(request({ tool: PATH_ACCESS_TOOL, toolArgs: { path: '/a.txt', kind: 'file' }, argsTruncated: true }));
        expect(allow).toBeNull();
        expect(deny).toBeTruthy();
        expect(screen.getByTestId('notif-cut-short')).toHaveTextContent(
            "Part of this request is too long to show, so it can't be allowed. Deny it and ask GAIA to do it in smaller steps.",
        );
    });

    it('is refused by the store if an allow reaches it anyway', async () => {
        useNotificationStore.setState({ notifications: [request({ tool: 'run_shell_command', argsTruncated: true })] });
        await expect(useNotificationStore.getState().respondToPermission('p-1', 'allow')).rejects.toThrow(/too long to show/);
        expect(useNotificationStore.getState().notifications[0].response).toBeUndefined();
    });

    it('treats a script past the shown cap as cut, with the same sentence', async () => {
        const n = request({ tool: 'execute_python_file', toolArgs: { file_path: '/x/big.py', _script: { text: 'a = 1', hidden_lines: 40 } } });
        const { allow, deny } = shown(n);
        expect(allow).toBeNull();
        expect(deny).toBeTruthy();
        expect(screen.getByTestId('notif-cut-short')).toHaveTextContent('too long to show');
        await expect(useNotificationStore.getState().respondToPermission('p-1', 'allow')).rejects.toThrow(/too long to show/);
    });

    it('says why an unreadable script is shown nowhere, and keeps only Deny', async () => {
        const n = request({ tool: 'execute_python_file', toolArgs: { file_path: '/x/gone.py', _script: { unreadable: 'missing' } } });
        const { allow } = shown(n);
        expect(allow).toBeNull();
        expect(screen.getByTestId('notif-cut-short')).toHaveTextContent("This script can't be read");
        await expect(useNotificationStore.getState().respondToPermission('p-1', 'allow')).rejects.toThrow(/can't be read/);
    });
});
