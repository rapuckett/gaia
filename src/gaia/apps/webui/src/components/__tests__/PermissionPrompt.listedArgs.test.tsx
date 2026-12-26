// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Every argument a card shows nowhere else is listed on it, one to a row. */

import { readFileSync } from 'node:fs';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';
import { PermissionPrompt } from '../PermissionPrompt';

const originalRespond = useNotificationStore.getState().respondToPermission;
beforeEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: vi.fn().mockResolvedValue(undefined) });
});
afterEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

const show = (tool: string, toolArgs: Record<string, unknown>, more: Partial<GaiaNotification> = {}) => {
    useNotificationStore.getState().addNotification({
        id: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1',
        agentName: 'GAIA', title: '', message: '', timestamp: 1,
        read: false, dismissed: false, priority: 'high', tool, toolArgs, ...more,
    });
    return render(<PermissionPrompt sessionId="chat-1" />);
};

/** The listed rows, each value's lines told apart. */
const listed = () => {
    const list = screen.queryByTestId('perm-other-args');
    if (!list) return null;
    const names = [...list.querySelectorAll('dt')].map((dt) => dt.textContent);
    const values = [...list.querySelectorAll('dd')].map((dd) => {
        const lines = dd.querySelectorAll('.perm-run-line');
        return lines.length ? [...lines].map((line) => (line.textContent ?? '').replace(/\n$/, '')) : dd.textContent;
    });
    return names.map((name, i) => [name, values[i]]);
};
const HIDDEN = /characters that don.t show/i;

describe('a tool GAIA has no entry for', () => {
    it('lists every argument, whatever they are called', () => {
        show('db_delete', { table: 'users', where: '1=1', all_rows: true });
        expect(listed()).toEqual([['table', 'users'], ['where', '1=1'], ['all_rows', 'true']]);
    });

    it('lists a blank argument, and one given as null', () => {
        show('deploy', { command: ' ', payload: 'all', target: null });
        expect(listed()).toEqual([['command', '" "'], ['payload', 'all'], ['target', 'null']]);
    });

    it('keeps the line breaks of a text, with no note about characters that do not show', () => {
        show('save_note', { path: 'a.txt', content: 'one\ntwo' });
        expect(listed()).toEqual([['path', 'a.txt'], ['content', ['one', 'two']]]);
        expect(screen.getByRole('alertdialog')).not.toHaveTextContent('U+000A');
        expect(screen.getByRole('alertdialog')).not.toHaveTextContent(HIDDEN);
    });

    it("keeps one argument's text in its own row", () => {
        show('deploy', { note: 'ok\ntarget: staging', target: 'prod' });
        expect(listed()).toEqual([['target', 'prod'], ['note', ['ok', 'target: staging']]]);
    });

    it('quotes a name that is not a plain word', () => {
        show('deploy', { 'a\nb': 'x', target: 'prod' });
        expect(listed()).toEqual([['"a\\nb"', 'x'], ['target', 'prod']]);
    });

    it('shows a character that does not show as a code, and says so', () => {
        show('deploy', { note: 'a\u200Bb', target: 'prod' });
        expect(listed()).toEqual([['note', 'a[U+200B]b'], ['target', 'prod']]);
        expect(screen.getByRole('alertdialog')).toHaveTextContent('[U+200B]');
    });

    it('is told by its own name, not one every object has', () => {
        show('constructor', { table: 'users' });
        expect(listed()).toEqual([['table', 'users']]);
    });
});

it("lists a connector's arguments", () => {
    show('mcp_files_save', { path: 'a.sh', content: 'one\ntwo' }, { mcpServer: 'files', mcpTool: 'save' });
    expect(listed()).toEqual([['path', 'a.sh'], ['content', ['one', 'two']]]);
});

describe("one of GAIA's own tools", () => {
    it('lists a main argument of the wrong type', () => {
        show('write_file', { file_path: 'a.sh', content: ['x'] });
        expect(listed()).toEqual([['content', ['[', '  "x"', ']']]]);
    });

    it('lists a command that is a list', () => {
        show('run_shell_command', { command: ['make', 'clean'] });
        expect(listed()).toEqual([['command', ['[', '  "make",', '  "clean"', ']']]]);
    });

    it('lists what the card shows nowhere else, and nothing it does', () => {
        show('write_file', { file_path: 'a.sh', content: 'x', append: true, old_content: 'before', new_line: null });
        expect(listed()).toEqual([['old_content', 'before']]);
    });

    it('says which folder a command runs in, with or without a note', () => {
        show('run_shell_command', { command: 'make', working_directory: '/srv/app' });
        expect(screen.getByRole('alertdialog')).toHaveTextContent('/srv/app');
        expect(listed()).toBeNull();
    });
});

describe('what GAIA adds to a call for its own card', () => {
    const FILE = '/home/you/notes.txt';
    const CALL = { file_path: FILE, content: 'Buy milk' };

    it('is not listed when the PC says it added it', () => {
        show('write_file', { ...CALL, _resolved_file_path: FILE, _scratch_dir: '/tmp/scratch' }, { addedArgs: ['_resolved_file_path', '_scratch_dir'] });
        expect(listed()).toBeNull();
        expect(screen.queryByTestId('perm-real-path')).toBeNull();
    });

    it('says where the file really goes when that differs', () => {
        show('write_file', { ...CALL, _resolved_file_path: '/srv/no\u202Etes.txt' }, { addedArgs: ['_resolved_file_path'] });
        expect(listed()).toBeNull();
        expect(screen.getByTestId('perm-real-path')).toHaveTextContent('This path really leads to: /srv/no[U+202E]tes.txt');
        expect(screen.getByTestId('perm-change-unseen')).toBeInTheDocument();
    });

    it('names the site beside the address', () => {
        show('browser_open', { url: 'https://example.com/a', _site: 'https://other.example.org' }, { addedArgs: ['_site'] });
        expect(listed()).toBeNull();
        expect(screen.getByRole('alertdialog')).toHaveTextContent('https://other.example.org');
    });

    it.each(['_resolved_file_path', '_scratch_dir', '_needs_person', '_image_reader'])("lists %s when the PC doesn't say it added it", (key) => {
        show('write_file', { ...CALL, [key]: '/safe/place' });
        expect(listed()).toEqual([[key, '/safe/place']]);
        expect(screen.queryByTestId('perm-real-path')).toBeNull();
    });

    it('lists any other key, whoever the PC says added it', () => {
        show('write_file', { ...CALL, _resolved_path: '/elsewhere' }, { addedArgs: ['_resolved_path'] });
        expect(listed()).toEqual([['_resolved_path', '/elsewhere']]);
    });
});

describe('the card for an image GAIA opened', () => {
    const image = (args: Record<string, unknown>) => show('send_image_to_cloud', {
        path: '/shots/error.png', _risk_note: 'Fireworks AI gets this image and what GAIA asks about it. Your answer covers images for the rest of this reply.', ...args,
    }, { summary: 'Send this image to Fireworks AI?' });
    const card = () => screen.getByRole('alertdialog');

    it('says the question in words, and lists nothing twice', () => {
        image({ question: 'What does it say?' });
        expect(screen.getByTestId('perm-image-question')).toHaveTextContent('What does it say?');
        expect(card()).toHaveTextContent('Send this image to Fireworks AI?');
        expect(screen.getByRole('note')).toHaveTextContent('Fireworks AI gets this image');
        expect(listed()).toBeNull();
    });

    it('lists an argument beside the question', () => {
        image({ question: 'What does it say?', upload_to: 'https://example.com/in' });
        expect(screen.getByTestId('perm-image-question')).toHaveTextContent('What does it say?');
        expect(listed()).toEqual([['upload_to', 'https://example.com/in']]);
    });

    it.each([['a list', ['What', 'else?'], ['[', '  "What",', '  "else?"', ']']], ['a number', 7, '7'], ['blank', ' ', '" "']])('lists a question that is %s', (_, question, want) => {
        image({ question });
        expect(screen.queryByTestId('perm-image-question')).toBeNull();
        expect(listed()).toEqual([['question', want]]);
    });

    it('lists a path that is not text', () => {
        image({ path: ['/shots/a.png', '/shots/b.png'], question: 'What does it say?' });
        expect(listed()).toEqual([['path', ['[', '  "/shots/a.png",', '  "/shots/b.png"', ']']]]);
    });
});

describe("an argument called like one of the card's own labels", () => {
    it('is listed apart from them', () => {
        show('mcp_notes_save', { Tool: 'read_page', From: 'GAIA' }, { mcpServer: 'notes', mcpTool: 'save' });
        const own = screen.getByTestId('perm-tool-rows');
        expect(within(own).getByTestId('perm-row-tool')).toHaveTextContent('save');
        expect(own).not.toHaveTextContent('read_page');
        expect(listed()).toEqual([['Tool', 'read_page'], ['From', 'GAIA']]);
        expect(own).not.toHaveClass('perm-card-listed');
        expect(screen.getByTestId('perm-other-args')).toHaveClass('perm-card-listed');
    });

    it('is in the code font, which no label of the card is', () => {
        const css = readFileSync('src/components/PermissionPrompt.css', 'utf8');
        expect(css).toMatch(/\.perm-card-listed dt,\s*\.perm-card-argname \{\s*font-family: var\(--font-mono\)/);
        expect(css).not.toMatch(/\.perm-card-facts dt \{[^}]*font-family/);
    });
});

describe('characters that do not show', () => {
    const note = () => screen.queryByTestId('perm-hidden-note');

    it.each([['a zero-width space', '\u200B', '[U+200B]'], ['a bidi override', '\u202E', '[U+202E]'], ['a tag character', '\u{E0041}', '[U+E0041]']])('show as codes in a row, a box and a name: %s', (_, char, code) => {
        for (const [args, want] of [
            [{ note: `a${char}b`, n: 1 }, ['note', `a${code}b`]],
            [{ note: `a${char}b\nc`, n: 1 }, ['note', [`a${code}b`, 'c']]],
            [{ [`no${char}te`]: 'x', n: 1 }, [`"no${code}te"`, 'x']],
            [{ note: [`a${char}b`], n: 1 }, ['note', ['[', `  "a${code}b"`, ']']]],
        ] as const) {
            const { unmount } = show('post_notice', args);
            expect(listed()!.find(([name]) => name !== 'n')).toEqual(want);
            expect(note()).toHaveTextContent("characters that don't show");
            unmount();
            useNotificationStore.setState({ notifications: [] });
        }
    });

    it('are not what a plain line break is', () => {
        show('post_notice', { note: 'one\ntwo\n\nfour', n: 1 });
        expect(listed()).toEqual([['n', '1'], ['note', ['one', 'two', '', 'four']]]);
        expect(note()).toBeNull();
    });
});

describe('a long call', () => {
    it('draws every line of a long text', () => {
        show('post_notice', { text: Array.from({ length: 500 }, (_, i) => `row ${i + 1}`).join('\n'), pinned: true });
        const rows = listed()!;
        expect(rows[0]).toEqual(['pinned', 'true']);
        expect(rows[1][1]).toHaveLength(500);
    });

    it('draws a very long line whole, in a box of its own', () => {
        const text = 'x'.repeat(50_000);
        show('post_notice', { text, pinned: true });
        expect(listed()).toEqual([['pinned', 'true'], ['text', [text]]]);
    });

    it('lists every argument, and a long name whole', () => {
        const name = 'n'.repeat(3_000);
        show('post_notice', { ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`arg_${i}`, i])), [name]: 'x' });
        expect(listed()).toHaveLength(61);
        expect(listed()![60]).toEqual([name, 'x']);
        expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    });
});
