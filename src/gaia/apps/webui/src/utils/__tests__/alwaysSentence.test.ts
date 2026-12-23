// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { compose, type MessageRef, type Say } from '../../i18n/registry';
import type { GaiaNotification } from '../../types/agent';
import { alwaysSentence, exactCommandRef } from '../permissionPrompts.core';

const card = (tool: string, alwaysScope: string, toolArgs: Record<string, unknown> = {}) => ({ id: '1', type: 'permission_request', tool, toolLabel: 'using a tool', alwaysScope, toolArgs }) as unknown as GaiaNotification;

function sentence(n: GaiaNotification, everywhere = false, exact: MessageRef | null = null): string | null {
    let made: string | null = null;
    compose('en', (say: Say) => (made = alwaysSentence(n, everywhere, exact, (v) => v, say)) ?? '');
    return made;
}

describe('the Always sentence says exactly what the answer grants', () => {
    it.each([
        ['write_file', 'write_file on notes.txt', 'Always allow writing notes.txt'],
        ['edit_file', 'edit_file on notes.txt', 'Always allow editing notes.txt'],
        ['write_file', 'changes to files in /srv/data', 'Always allow changing files in /srv/data'],
        ['bash_execute', 'bash_execute:cmd:git', 'Always allow running git commands'],
        ['bash_execute', 'bash_execute:exact:git status', 'Always allow running git status'],
    ])('%s, %s', (tool, scope, start) => {
        expect(sentence(card(tool, scope))).toBe(`${start} in this chat`);
        expect(sentence(card(tool, scope), true)).toBe(`${start} in every chat`);
    });

    it.each([
        ['replace_function', 'replace_function on app.py', 'Always allow changing code in app.py'],
        ['file_write', 'file_write on notes.txt', 'Always allow writing notes.txt'],
    ])('%s, %s', (tool, scope, start) => {
        expect(sentence(card(tool, scope))).toBe(`${start} in this chat`);
    });

    it.each([
        ['write_file', 'write_file on files in data', 'Always allow writing files in data'],
        ['edit_file', 'edit_file on files in data', 'Always allow editing files in data'],
        ['replace_function', 'replace_function on files in data', 'Always allow replacing files in data'],
    ])('per-folder %s, %s', (tool, scope, start) => {
        expect(sentence(card(tool, scope))).toBe(`${start} in this chat`);
        expect(sentence(card(tool, scope), true)).toBe(`${start} in every chat`);
    });

    it('a multi-line command is named as this exact one', () => {
        const n = card('bash_execute', 'bash_execute:exact:ls\npwd', { command: 'ls\npwd' });
        expect(sentence(n, false, exactCommandRef(n))).toBe('Always allow running this exact command in this chat');
    });

    it.each([
        ['write_file', 'something new'],
        ['bash_execute', 'bash_execute on files in /srv/data'],
    ])('leaves %s, %s to the caller rather than naming less than it covers', (tool, scope) => {
        expect(sentence(card(tool, scope))).toBeNull();
    });
});

describe('no Always label falls back to the nested wording', () => {
    const scopes: [string, string][] = [
        ['write_file', 'write_file on notes.txt'],
        ['file_write', 'file_write on files in /srv/data'],
        ['write_python_file', 'write_python_file on files in /srv/data'],
        ['write_markdown_file', 'write_markdown_file on a.md'],
        ['edit_file', 'edit_file on notes.txt'],
        ['edit_file', 'edit_file on files in /srv/data'],
        ['edit_python_file', 'edit_python_file on files in /srv/data'],
        ['replace_function', 'replace_function on app.py'],
        ['replace_function', 'replace_function on files in /srv/data'],
        ['update_gaia_md', 'update_gaia_md on GAIA.md'],
        ['write_file', 'changes to files in /srv/data'],
        ['bash_execute', 'bash_execute:cmd:git'],
        ['bash_execute', 'bash_execute:exact:git status'],
    ];
    const tools = /\b(write_file|file_write|write_python_file|write_markdown_file|edit_file|file_edit|edit_python_file|replace_function|update_gaia_md|bash_execute)\b/;

    it.each(['en', 'de', 'es-419', 'pt-BR', 'ar'] as const)('%s: no raw tool id and at most the one colon', (locale) => {
        for (const [tool, scope] of scopes) {
            for (const everywhere of [false, true]) {
                const n = card(tool, scope);
                let made: string | null = null;
                compose(locale, (say: Say) => (made = alwaysSentence(n, everywhere, null, (v) => v, say)) ?? '');
                expect(made, `${tool}, ${scope}`).not.toBeNull();
                expect(made).not.toMatch(tools);
                expect((made as unknown as string).split(':').length - 1).toBeLessThanOrEqual(0);
            }
        }
    });
});
