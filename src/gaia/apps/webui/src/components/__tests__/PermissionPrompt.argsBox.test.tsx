// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** What a call hands its tool sits in one titled box, under what is approved and apart from the card's own rows. */

import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatStore } from '../../stores/chatStore';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';
import { PermissionPrompt } from '../PermissionPrompt';

const originalRespond = useNotificationStore.getState().respondToPermission;
beforeEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: vi.fn().mockResolvedValue(undefined) });
});
afterEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
    useChatStore.setState({ locale: 'en' });
});

const show = (tool: string, toolArgs: Record<string, unknown>, more: Partial<GaiaNotification> = {}) => {
    useNotificationStore.getState().addNotification({
        id: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1',
        agentName: 'GAIA', title: '', message: '', timestamp: 1,
        read: false, dismissed: false, priority: 'high', tool, toolArgs, ...more,
    });
    return render(<PermissionPrompt sessionId="chat-1" />);
};
const connector = { mcpServer: 'tides', mcpServerLabel: 'Tide Tables', mcpTool: 'tide_height' };
const box = () => screen.getByRole('group', { name: 'What GAIA will send' });
const names = (inside: HTMLElement) => [...inside.querySelectorAll('dt, .perm-card-argname')].map((name) => name.textContent);

describe('the box of what a call sends', () => {
    it.each<[string, string, Partial<GaiaNotification>]>([
        ['a tool GAIA has no entry for', 'frob_widget', {}],
        ['a connector\'s tool', 'mcp_tides_tide_height', connector],
    ])('holds arguments named From, Tool and in, as they were sent, for %s', (_, tool, more) => {
        show(tool, { From: 'Whitby', Tool: 'gauge', in: 'metres' }, more);
        expect(names(box())).toEqual(['From', 'Tool', 'in']);
        const own = [...screen.getByRole('alertdialog').querySelectorAll('dt')].filter((dt) => !box().contains(dt));
        expect(own.map((dt) => dt.textContent)).toEqual(more.mcpTool ? ['Tool', 'From'] : ['Tool']);
        for (const dt of own) expect(dt.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('holds who it goes to, what may run and the rest together', () => {
        show('deploy', { note: 'Tuesday', code: 'ship()', to: ['ada@example.com'], command: 'make ship' });
        expect(names(box()).sort()).toEqual(['code', 'command', 'note', 'to']);
        for (const text of ['ada@example.com', 'make ship', 'ship()', 'Tuesday']) expect(box()).toHaveTextContent(text);
        expect(screen.getAllByTestId('perm-args-box')).toHaveLength(1);
    });

    it.each<[string, string, Partial<GaiaNotification>]>([
        ['a tool GAIA has no entry for', 'frob_widget', {}],
        ["a connector's tool", 'mcp_tides_tide_height', connector],
    ])('holds the folder %s is given, with no folder line above', (_, tool, more) => {
        show(tool, { working_directory: '/srv/tides', note: 'Tuesday' }, more);
        expect(names(box())).toEqual(['working_directory', 'note']);
        expect(box()).toHaveTextContent('/srv/tides');
        expect(document.querySelector('.perm-card-place')).toBeNull();
    });

    it("leaves the folder of GAIA's own command above the box", () => {
        show('run_shell_command', { command: 'make', working_directory: '/srv/tides', zz: '1' });
        expect(names(box())).toEqual(['zz']);
        const place = document.querySelector('.perm-card-place')!;
        expect(place).toHaveTextContent('in /srv/tides');
        expect(box()).not.toContainElement(place as HTMLElement);
    });

    it('leaves the folder of a save of files on a line of its own', () => {
        show('write_files', { folder: '/srv/notes', files: [{ path: '/srv/notes/a.md', content: 'hi' }, { path: '/srv/notes/b.md', content: 'ho' }], working_directory: '/srv/tides' });
        expect(document.querySelector('.perm-card-place')).toHaveTextContent('in /srv/tides');
        expect(screen.queryByTestId('perm-args-box')).toBeNull();
    });

    it('lists who it goes to, then the short ones, then what is long, with the code last', () => {
        const long = Array.from({ length: 30 }, (_, i) => `echo berth ${i}`).join('\n');
        show('deploy', { code: long, script: long, story: long, environment: 'production', command: 'make ship', to: ['ada@example.com'], wipe_first: 'yes' });
        expect(names(box())).toEqual(['to', 'command', 'environment', 'wipe_first', 'story', 'script', 'code']);
    });

    it('puts the code last even when it is short', () => {
        show('deploy', { code: 'ship()', note: 'Tuesday' });
        expect(names(box())).toEqual(['note', 'code']);
    });

    it('names a single argument too', () => {
        show('frob_widget', { path: 'notes.txt' });
        expect(names(box())).toEqual(['path']);
        expect(box()).toHaveTextContent('notes.txt');
    });

    it('comes under the command it goes with', () => {
        show('run_shell_command', { command: 'git status', cwd: '/srv/repo' });
        expect(names(box())).toEqual(['cwd']);
        const command = screen.getByText('git status');
        expect(box()).not.toContainElement(command);
        expect(command.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("holds a connector's call that arrives as one line", () => {
        show('mcp_tides_tide_height', {}, { ...connector, toolArgs: undefined, summary: 'harbour=Whitby, From=Leeds' });
        expect(box()).toHaveTextContent('harbour=Whitby, From=Leeds');
    });

    it.each<[string, string, Record<string, unknown>, Partial<GaiaNotification>]>([
        ['a tool without arguments', 'frob_widget', {}, {}],
        ["a connector's tool without arguments", 'mcp_tides_tide_height', {}, { ...connector, summary: 'tide_height' }],
        ['a save', 'write_file', { file_path: '/srv/notes.txt', content: 'Buy milk' }, {}],
        ['an edit', 'edit_file', { file_path: '/srv/notes.txt', old_content: 'a', new_content: 'b' }, {}],
        ['a command alone', 'run_shell_command', { command: 'git status' }, {}],
    ])('is not on the card for %s', (_, tool, args, more) => {
        show(tool, args, more);
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
        expect(screen.queryByTestId('perm-args-box')).toBeNull();
    });

    it.each(['en', 'ar'] as const)('leaves an indented last line with the text it belongs to (%s)', (locale) => {
        useChatStore.setState({ locale });
        const line = "This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back.";
        show('frob_widget', {}, { toolArgs: undefined, summary: `Run 'frob_widget'?\nbody:\n    Hello\n    ${line}` });
        expect(screen.queryAllByRole('note')).toEqual([]);
        expect(screen.getByRole('alertdialog')).toHaveTextContent(line);
    });

    it.each(['en', 'ar', 'de'] as const)('shows every line of a command that arrives as text (%s)', (locale) => {
        useChatStore.setState({ locale });
        const line = "GAIA can't check where this command reads or writes: 'tide --station whitby'. It can reach files outside the folders this chat may use.";
        show('run_shell_command', {}, { toolArgs: undefined, summary: `git status\n${line}` });
        expect(screen.getByRole('alertdialog')).toHaveTextContent('tide --station whitby');
    });

    it('is titled in Arabic with the English beside it, and leaves the names alone', () => {
        useChatStore.setState({ locale: 'ar' });
        show('frob_widget', { From: 'Whitby', in: 'metres' });
        const group = screen.getByTestId('perm-args-box');
        const title = group.querySelector('.perm-card-box-title')!;
        expect(title).toHaveTextContent('ما سيرسله GAIA');
        expect(within(title as HTMLElement).getByText(/What GAIA will send/)).toHaveClass('i18n-gloss');
        expect(names(group)).toEqual(['From', 'in']);
    });

    it('counts a long run of no-break spaces in a name or a value, and says so', () => {
        const gap = '\u00A0'.repeat(40);
        show('frob_widget', { note: `ok${gap}From` });
        expect(box()).toHaveTextContent('ok[U+00A0 ×40]From');
        expect(screen.getByRole('alertdialog')).toHaveTextContent(/characters that don.t show/i);
    });

    it('leaves the odd no-break space in a sentence', () => {
        show('frob_widget', { note: '5\u00A0km to\u00A0go' });
        expect(box().textContent).not.toContain('U+00A0');
    });
});
