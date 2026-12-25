// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A card says once that something on it doesn't show: what a file card saves, or else what runs. */

import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';

const originalRespond = useNotificationStore.getState().respondToPermission;
beforeEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: vi.fn().mockResolvedValue(undefined) });
});
afterEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

const SAVED = "This text holds characters that don't show. Those appear as [U+XXXX]; they are saved as written.";
const RUNS = "This holds characters that don't show. They appear as [U+XXXX] so you see what will run.";
const OUTSIDE = "This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back.";
const EXISTING = "This file is already there, outside this chat's folders. Allowing it once covers only this change.";
const CALENDAR_NOTE = "This text holds characters that don't show. Those appear as [U+XXXX]; ideograph variant marks are kept as written. They are saved as written.";

type Call = [tool: string, args: Record<string, unknown>, extra?: Partial<GaiaNotification>];
/** Each card, given the name it goes by and the text it carries. */
const CARDS: Record<string, { says: string; call: (name: string, text: string) => Call }> = {
    'a single save': { says: SAVED, call: (name, text) => ['write_file', { file_path: `/tmp/${name}.md`, content: text }] },
    'a new file outside': { says: SAVED, call: (name, text) => ['write_file', { file_path: `/tmp/${name}.md`, content: text, _risk_note: OUTSIDE }] },
    'a replace': { says: SAVED, call: (name, text) => ['write_file', { file_path: `/tmp/${name}.md`, content: text, _risk_note: EXISTING }] },
    'an append': { says: SAVED, call: (name, text) => ['write_file', { file_path: `/tmp/${name}.md`, content: text, append: true }] },
    'an edit': { says: SAVED, call: (name, text) => ['edit_file', { file_path: `/tmp/${name}.md`, old_content: 'a', new_content: text }] },
    'a file list': {
        says: SAVED,
        call: (name, text) => ['write_files', { folder: '/tmp', files: [{ path: `/tmp/${name}.md`, content: text }, { path: '/tmp/b.md', content: 'b' }], _risk_note: OUTSIDE }],
    },
    'a calendar event': {
        says: RUNS,
        call: (name, text) => ['calendar/create_calendar_event', { title: name, description: text, start: '2026-11-03T09:00:00Z', end: '2026-11-03T10:00:00Z', notify_attendees: [], calendar_account: 'me@x.com' }],
    },
    'a calendar event with its own note': {
        says: RUNS,
        call: (name, text) => ['calendar/create_calendar_event', { title: name, description: text, start: '2026-11-03T09:00:00Z', end: '2026-11-03T10:00:00Z', notify_attendees: [], calendar_account: 'me@x.com', _risk_note: CALENDAR_NOTE }],
    },
    'a connector call': { says: RUNS, call: (name, text) => ['mcp_notes_save', { [name]: 'x', body: text }, { mcpServer: 'notes', mcpTool: 'save' }] },
    'an unlisted tool': { says: RUNS, call: (name, text) => ['sync_ledger', { [name]: 'x', body: text }] },
    'a command': { says: RUNS, call: (name, text) => ['run_shell_command', { command: `echo ${text}`, working_directory: `/tmp/${name}` }] },
};

function show([tool, toolArgs, extra]: Call) {
    useNotificationStore.getState().addNotification({
        id: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1', agentName: 'GAIA', title: 'Allow?', message: '',
        timestamp: 1, read: false, dismissed: false, priority: 'high', tool, toolArgs, ...extra,
    });
    render(<PermissionPrompt sessionId="chat-1" />);
    const all = document.body.textContent ?? '';
    return { saved: all.split(SAVED).length - 1, runs: all.split(RUNS).length - 1, own: all.split(CALENDAR_NOTE).length - 1 };
}

const HIDDEN = '\u202E';

describe('one notice about characters that do not show', () => {
    for (const [card, { says, call }] of Object.entries(CARDS)) {
        it.each([
            ['the name', `n${HIDDEN}`, 'plain'],
            ['the text', 'plain', `t${HIDDEN}`],
            ['both', `n${HIDDEN}`, `t${HIDDEN}`],
        ])(`${card}, hidden in %s`, (_where, name, text) => {
            expect(show(call(name, text))).toEqual({ saved: says === SAVED ? 1 : 0, runs: says === RUNS ? 1 : 0, own: 0 });
        });

        it(`${card}, with nothing hidden`, () => {
            const [tool, { _risk_note, ...args }, extra] = call('n', 'plain');
            expect(show([tool, _risk_note === CALENDAR_NOTE ? args : { ...args, ...(_risk_note ? { _risk_note } : {}) }, extra])).toEqual({ saved: 0, runs: 0, own: 0 });
        });
    }
});
