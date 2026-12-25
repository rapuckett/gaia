// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// @vitest-environment node

/** What an approval card shows of a call follows from the tool, not from which argument names it carries. */

import { describe, expect, it } from 'vitest';
import type { GaiaNotification } from '../../types/agent';
import { fileChange } from '../permissionChange.core';
import { argLines, argRows, callCode, callCommand, summarizeField, takesAnyArgs, unshownArgs } from '../permissionPrompts.core';

const call = (tool: string, toolArgs: Record<string, unknown>, more: Partial<GaiaNotification> = {}) =>
    ({ type: 'permission_request', tool, toolArgs, ...more }) as GaiaNotification;

const MIXED = { file_path: 'a.sh', content: 'saved', old_content: 'before', new_content: 'after' };

describe('the preview of a file change', () => {
    it.each(['write_file', 'file_write', 'write_python_file', 'write_markdown_file'])('%s shows the content it saves', (tool) => {
        expect(fileChange(tool, MIXED)).toEqual({ kind: 'write', text: 'saved' });
        expect(fileChange(tool, { ...MIXED, append: true })).toEqual({ kind: 'append', text: 'saved' });
    });

    it.each(['edit_file', 'file_edit', 'edit_python_file'])('%s shows the lines it changes', (tool) => {
        expect(fileChange(tool, MIXED)).toEqual({ kind: 'edit', lines: ['-before', '+after'] });
    });

    it.each(['mcp_files_save', 'some_new_tool', 'run_shell_command', undefined])('%s has none', (tool) => {
        expect(fileChange(tool, MIXED)).toBeNull();
    });
});

describe("the card's main line", () => {
    it.each([
        ['browser_open', { command: 'git status', url: 'https://example.com' }, 'url', 'https://example.com'],
        ['browser_browse', { goal: 'tides', start_url: 'https://example.com', url: 'x' }, 'start_url', 'https://example.com'],
        ['fetch_page', { file_path: 'notes.txt', url: 'https://example.com' }, 'url', 'https://example.com'],
        ['write_file', { command: 'git status', file_path: 'a.sh', content: 'x' }, 'file_path', 'a.sh'],
        ['file_write', { path: 'a.sh', content: 'x' }, 'path', 'a.sh'],
        ['run_shell_command', { command: 'make', file_path: 'a.sh' }, 'command', 'make'],
        ['install_skill', { command: 'git status', name: 'coding' }, 'name', 'coding'],
        ['search_web', { path: 'a.sh', query: 'tides' }, 'query', 'tides'],
        ['browser_snapshot', { _site: 'https://example.com', command: 'x' }, '_site', 'https://example.com'],
    ])('%s shows what it takes', (tool, args, key, text) => {
        expect(summarizeField(call(tool, args))).toEqual({ key, text });
    });

    it('is empty for a GAIA tool that takes none of them', () => {
        expect(summarizeField(call('remember', { fact: 'x', command: 'git status' }))).toEqual({ key: '', text: '' });
    });

    it('is empty for a connector, and for a tool GAIA has no entry for that takes more than one argument', () => {
        const none = { key: '', text: '' };
        expect(summarizeField(call('some_new_tool', { command: 'git status', target: 'prod', _risk_note: 'Unusual.' }))).toEqual(none);
        expect(summarizeField(call('mcp_x_run', { command: 'git status' }, { mcpServer: 'x', mcpTool: 'run' }))).toEqual(none);
    });

    it('is the one both agents use when a file has two paths', () => {
        expect(summarizeField(call('index_document', { path: 'b.md', file_path: 'a.md' }))).toEqual({ key: 'file_path', text: 'a.md' });
        expect(summarizeField(call('write_file', { path: 'b.md', file_path: 'a.md', content: 'x' }))).toEqual({ key: 'file_path', text: 'a.md' });
    });

    it("keeps an unknown tool's only argument as it is", () => {
        expect(summarizeField(call('some_new_tool', { path: 'a.txt', _risk_note: 'Unusual.' }))).toEqual({ key: 'path', text: 'a.txt' });
    });

    it('is empty for an unknown tool with none of those names', () => {
        expect(summarizeField(call('some_new_tool', { thing: 'x' }))).toEqual({ key: '', text: '' });
    });
});

describe('a command or code', () => {
    it('is read only from a tool that runs it, or one GAIA has no entry for', () => {
        const args = { command: 'make', code: 'print(1)' };
        expect(callCommand(call('run_shell_command', args))).toBe('make');
        expect(callCommand(call('browser_open', args))).toBe('');
        expect(callCommand(call('mcp_x_run', args))).toBe('make');
        expect(callCode(call('run_python', args))).toBe('print(1)');
        expect(callCode(call('browser_open', args))).toBe('');
        expect(callCode(call('some_new_tool', args))).toBe('print(1)');
    });
});

describe('the arguments a card shows nowhere else', () => {
    const others = (tool: string, args: Record<string, unknown>, shown: string[] = []) => unshownArgs(call(tool, args), new Set(shown));

    it('leave out a null only where GAIA knows what the tool makes of it', () => {
        expect(others('write_file', { file_path: 'a', append: null, mode: 1 }, ['file_path'])).toEqual({ mode: 1 });
        expect(others('some_new_tool', { target: null })).toEqual({ target: null });
        expect(others('write_file', { file_path: 'a' }, ['file_path'])).toBeNull();
    });

    it('read as one line each, with a value of several barred on every line', () => {
        const rows = argRows({ note: 'ok\ntarget: staging', target: 'prod', dry: false, 'a\nb': 1 });
        expect(argLines(rows)).toBe('note:\n\u2502 ok\n\u2502 target: staging\ntarget: prod\ndry: false\n"a\\nb": 1');
        expect(rows.some(({ coded }) => coded)).toBe(false);
    });

    it('keep line breaks, and mark what does not show by the kind of argument', () => {
        expect(argRows({ target: 'a\nb\u200Dc', note: 'a\nb\u200Dc\u200Bd' })).toEqual([
            { key: 'target', text: 'a\nb[U+200D]c', coded: true },
            { key: 'note', text: 'a\nb\u200Dc[U+200B]d', coded: true },
        ]);
    });

    it('are all of them for a tool named like something every object has', () => {
        expect(takesAnyArgs(call('constructor', {}))).toBe(true);
        expect(takesAnyArgs(call('toString', {}))).toBe(true);
    });

    it("are not for the browser pane's own tools, but are for its server command", () => {
        expect(takesAnyArgs(call('browser-pane/browser_eval', {}))).toBe(false);
        expect(takesAnyArgs(call('browser-pane/dev_server', {}))).toBe(true);
    });
});
