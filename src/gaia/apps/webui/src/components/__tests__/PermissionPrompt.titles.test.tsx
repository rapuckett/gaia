// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The card's title is a whole sentence, its rows name the tool, and nothing of what it asks is cut or hidden. */

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';

function card(over: Partial<GaiaNotification> = {}): GaiaNotification {
    return {
        id: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1',
        agentName: 'GAIA', title: '', message: '', timestamp: 1, read: false, dismissed: false, priority: 'high',
        tool: 'run_shell_command', toolArgs: { command: 'ls' },
        ...over,
    };
}

const show = (over: Partial<GaiaNotification> = {}) => {
    useNotificationStore.getState().addNotification(card(over));
    return render(<PermissionPrompt sessionId="chat-1" />);
};

beforeEach(() => useNotificationStore.setState({ notifications: [] }));
afterEach(() => { cleanup(); useNotificationStore.setState({ notifications: [] }); });

describe('titles', () => {
    it.each([
        ['run_shell_command', 'Run this command?'],
        ['write_file', 'Save this file?'],
        ['forget_everything', 'Erase everything GAIA remembers about you?'],
    ])('%s asks a whole sentence', (tool, sentence) => {
        show({ tool, toolArgs: {}, toolLabel: 'doing a thing' });
        expect(screen.getByRole('heading')).toHaveTextContent(sentence);
        expect(screen.getByRole('heading')).not.toHaveTextContent('Allow ');
    });

    it('names the tool in a Tool row when it has no sentence of its own', () => {
        show({ tool: 'frob_widget', toolArgs: {}, toolLabel: 'frob_widget' });
        expect(screen.getByRole('heading')).toHaveTextContent('Allow GAIA to use this tool?');
        expect(screen.getByTestId('perm-row-tool')).toHaveTextContent('frob_widget');
    });
});

describe('a connector card', () => {
    const mcp = { tool: 'mcp_tide_tide_height', mcpServer: 'tide', mcpServerLabel: 'Tide Tables', mcpTool: 'tide_height', toolArgs: { harbour: 'Whitby' }, alwaysScope: 'mcp:tide:tide_height' };

    it('shows the exact tool name and the server in rows that are always on the card', () => {
        show(mcp);
        expect(screen.getByRole('heading')).toHaveTextContent('Let GAIA use Tide Tables?');
        const tool = screen.getByTestId('perm-row-tool');
        expect(tool).toHaveTextContent('tide_height');
        expect(tool.tagName).toBe('CODE');
        expect(tool).toHaveAttribute('dir', 'ltr');
        expect(screen.getByTestId('perm-row-from')).toHaveTextContent('Tide Tables');
    });

    it('shows the whole server name in the title and the From row, never cut', () => {
        const long = 'Harbour Authority Tide Tables And Marine Forecasts';
        show({ ...mcp, mcpServerLabel: long });
        expect(screen.getByRole('heading')).toHaveTextContent(long);
        expect(screen.getByRole('heading')).not.toHaveTextContent('…');
        expect(screen.getByTestId('perm-row-from')).toHaveTextContent(long);
    });
});

describe('a deny-only card', () => {
    it('says why and shows no risk note', () => {
        show({
            argsTruncated: true,
            toolArgs: { command: 'rm -rf x\n… [+9,000 more characters not shown]', _risk_note: 'Can run any code, with your permissions.' },
        });
        expect(screen.getByTestId('perm-cut-short')).toBeInTheDocument();
        expect(screen.getByRole('alertdialog')).not.toHaveTextContent('Can run any code');
    });

    it('keeps the note on a card that can be allowed', () => {
        show({ toolArgs: { command: 'rm -rf x', _risk_note: 'Can run any code, with your permissions.' } });
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Can run any code');
    });
});

describe('every file is listed', () => {
    const FOLDER = '/home/ada/projects/site';
    const NEW = "This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back.";

    it('shows all of ten files, each by its whole path', () => {
        const files = Array.from({ length: 10 }, (_, i) => ({ path: `${FOLDER}/deep/folder/file-${i}.txt`, content: 'x' }));
        show({ tool: 'write_files', toolArgs: { folder: FOLDER, files, _risk_note: NEW } });
        const list = screen.getByTestId('perm-files');
        expect(within(list).getAllByRole('listitem')).toHaveLength(10);
        expect(within(list).getAllByTestId('perm-path')[9]).toHaveTextContent(`${FOLDER}/deep/folder/file-9.txt`);
        expect(screen.queryByText(/Show all/)).toBeNull();
        expect(screen.getByRole('heading')).toHaveTextContent('Save 10 new files?');
    });

    it('does not cut a long path', () => {
        const name = `${'a'.repeat(120)}.txt`;
        const files = [{ path: `${FOLDER}/${name}`, content: 'x' }, { path: `${FOLDER}/b.txt`, content: 'y' }];
        show({ tool: 'write_files', toolArgs: { folder: FOLDER, files, _risk_note: NEW } });
        expect(within(screen.getByTestId('perm-files')).getAllByTestId('perm-path')[0].textContent).toBe(`${FOLDER}/${name}`);
    });
});

describe('an email card', () => {
    const mail = (header: string) => show({ tool: 'send_now', toolArgs: { _exact_text: `${header}\n\nBody` } });

    it('says None for an empty To or Cc, quietly', () => {
        mail('From: me@x.co\nTo: \nCc: \nBcc: you@x.co\nSubject: Hi');
        const rows = screen.getByTestId('perm-mail-header');
        expect(rows.querySelectorAll('.perm-mail-none')).toHaveLength(2);
        expect(rows.querySelector('.perm-mail-none')).toHaveTextContent('None');
    });

    it('marks a Bcc-only send in the warning tone', () => {
        mail('From: me@x.co\nTo: \nBcc: you@x.co\nSubject: Hi');
        expect(screen.getByTestId('perm-mail-header').querySelector('.perm-mail-bcc-only')).toHaveTextContent('you@x.co');
    });

    it('leaves an ordinary send plain', () => {
        mail('From: me@x.co\nTo: you@x.co\nBcc: boss@x.co\nSubject: Hi');
        expect(screen.getByTestId('perm-mail-header').querySelector('.perm-mail-bcc-only')).toBeNull();
        expect(screen.getByRole('heading')).toHaveTextContent('Send this email now?');
    });
});
