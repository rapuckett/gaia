// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// @vitest-environment node

/** What an approval card shows of a call follows from the tool, not from which argument names it carries. */

import { describe, expect, it } from 'vitest';
import type { GaiaNotification } from '../../types/agent';
import { fileChange } from '../permissionChange.core';
import { callCode, callCommand, summarizeField } from '../permissionPrompts.core';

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

    it('shows every argument of a tool GAIA has no entry for', () => {
        expect(summarizeField(call('some_new_tool', { command: 'git status', target: 'prod', _risk_note: 'Unusual.' })))
            .toEqual({ key: '', text: 'command: git status · target: prod' });
        expect(summarizeField(call('mcp_x_run', { command: 'git status', target: 'prod' }, { mcpServer: 'x', mcpTool: 'run' })))
            .toEqual({ key: '', text: 'command: git status · target: prod' });
    });

    it("keeps an unknown tool's only argument as it is", () => {
        expect(summarizeField(call('some_new_tool', { path: 'a.txt', _risk_note: 'Unusual.' }))).toEqual({ key: 'path', text: 'a.txt' });
    });

    it('leaves an unknown tool with none of those names to its summary', () => {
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
