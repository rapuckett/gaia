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
        ['browser_click', 'browser_site:site:https://example.com', 'Always allow using GAIA Browser on https://example.com'],
        ['browser_click', 'Use GAIA Browser on https://example.com', 'Always allow using GAIA Browser on https://example.com'],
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

    it('a browser site goes through the caller\'s wording, so it can be isolated left to right', () => {
        let made: string | null = null;
        compose('en', (say: Say) => (made = alwaysSentence(card('browser_click', 'browser_site:site:https://example.com'), false, null, (v) => `\u2066${v}\u2069`, say)) ?? '');
        expect(made).toBe('Always allow using GAIA Browser on \u2066https://example.com\u2069 in this chat');
    });

    it.each([['a zero-width space', '\u200b', '[U+200B]'], ['a right-to-left override', '\u202e', '[U+202E]']])('a browser site with %s shows it, never hides it', (_, hidden, code) => {
        const said = sentence(card('browser_click', `browser_site:site:https://exa${hidden}mple.com`));
        expect(said).not.toContain(hidden);
        expect(said).toMatch(/^Always allow using GAIA Browser on https:\/\/exa.+mple\.com in this chat$/);
        expect(said).toContain(`https://exa${code}mple.com`);
    });

    it('a multi-line command is named as this exact one', () => {
        const n = card('bash_execute', 'bash_execute:exact:ls\npwd', { command: 'ls\npwd' });
        expect(sentence(n, false, exactCommandRef(n))).toBe('Always allow running this exact command in this chat');
    });

    it.each([
        ['write_file', 'write_file on files in /srv/data'],
        ['write_file', 'something new'],
    ])('leaves %s, %s to the caller rather than naming less than it covers', (tool, scope) => {
        expect(sentence(card(tool, scope))).toBeNull();
    });
});
