// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { compose, type MessageRef, type Say } from '../../i18n/registry';
import type { GaiaNotification } from '../../types/agent';
import { glossParts } from '../../i18n/registry';
import { translator } from '../../i18n/translator';
import { alwaysSentence, capCommandPrefix, capName, exactCommandRef, mcpAlwaysLabel, mcpSummaryArgs } from '../permissionPrompts.core';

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

    it.each([
        ['write_file', 'write_file on files in data', 'Always allow writing files in data'],
        ['edit_file', 'edit_file on files in data', 'Always allow editing files in data'],
        ['replace_function', 'replace_function on files in data', 'Always allow replacing files in data'],
    ])('per-folder %s, %s', (tool, scope, start) => {
        expect(sentence(card(tool, scope))).toBe(`${start} in this chat`);
        expect(sentence(card(tool, scope), true)).toBe(`${start} in every chat`);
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

describe('long names are cut on the Always button only', () => {
    it('cuts a file name in the middle and keeps its extension', () => {
        const cut = capName('quarterly-financial-summary-final-v2.xlsx');
        expect(cut.length).toBeLessThanOrEqual(24);
        expect(cut).toMatch(/^quarterly.+….*\.xlsx$/);
        expect(capName('notes.txt')).toBe('notes.txt');
    });

    it('cuts a folder name in the middle', () => {
        const cut = capName('a-very-long-project-folder-name-2026');
        expect(cut.length).toBeLessThanOrEqual(24);
        expect(cut).toContain('…');
    });

    it('cuts a command prefix at the end after a whole word', () => {
        expect(capCommandPrefix('docker compose up --build --force-recreate')).toBe('docker compose up…');
        expect(capCommandPrefix('git')).toBe('git');
    });

    it('lets the caller keep the capped name as one run', () => {
        const n = card('write_file', 'write_file on quarterly-financial-summary-final-v2.xlsx');
        let out = '';
        compose('en', (say: Say) => (out = alwaysSentence(n, false, null, (v) => v, say, true, (v) => v.replace(/-/g, '\u2011')) ?? ''));
        expect(out).toContain('quarterly\u2011');
        expect(out).not.toContain('-');
        expect(out).not.toContain('...');
    });

    it('applies on the sentence, and not when asked for the whole', () => {
        const n = card('write_file', 'write_file on quarterly-financial-summary-final-v2.xlsx');
        let capped = '';
        let whole = '';
        compose('en', (say: Say) => (capped = alwaysSentence(n, false, null, (v) => v, say) ?? ''));
        compose('en', (say: Say) => (whole = alwaysSentence(n, false, null, (v) => v, say, false) ?? ''));
        expect(capped).toContain('…');
        expect(capped).not.toContain('...');
        expect(capped).toMatch(/\.xlsx in this chat$/);
        expect(whole).toBe('Always allow writing quarterly-financial-summary-final-v2.xlsx in this chat');
        const cmd = card('bash_execute', 'bash_execute:cmd:docker compose up --build --force-recreate');
        compose('en', (say: Say) => (capped = alwaysSentence(cmd, false, null, (v) => v, say) ?? ''));
        expect(capped).toBe('Always allow running docker compose up… commands in this chat');
        const marked = (v: string) => `\ue000${v}\ue001`;
        compose('en', (say: Say) => (capped = alwaysSentence(cmd, false, null, marked, say) ?? ''));
        expect(capped).toBe('Always allow running \ue000docker compose up…\ue001 commands in this chat');
    });
});

describe('the English gloss stays a gloss when it starts its own line', () => {
    it('is found after a line break as after a space', () => {
        const label = '\u2069 \u2066(Always allow writing a.md)\u2069';
        expect(glossParts(`x${label}`)?.some((p) => p.gloss)).toBe(true);
        expect(glossParts(`x${label.replace(' ', '\n')}`)?.some((p) => p.gloss)).toBe(true);
    });
});

describe('a connector grant on the Always button', () => {
    const mcp = (tool: string, server: string, alwaysScope?: string) => ({ tool: `mcp_${server}_${tool}`, mcpServer: server, mcpTool: tool, alwaysScope }) as unknown as GaiaNotification;

    it('names the tool alone, with no server suffix', () => {
        expect(mcpAlwaysLabel(mcp('tide_height', 'harbour', 'tide_height'))).toBe('tide_height');
        expect(mcpAlwaysLabel(mcp('tide_height', 'harbour'))).not.toContain('(');
    });

    it('adds "from {server}" only when the backend scope says a second server offers the tool', () => {
        expect(mcpAlwaysLabel(mcp('tide_height', 'harbour', 'tide_height from harbour'))).toBe('tide_height from harbour');
        expect(mcpAlwaysLabel(mcp('tide_height', 'harbour', 'tide_height from harbour'), undefined, translator('ar'))).toContain('من');
        expect(mcpAlwaysLabel(mcp('tide_height', 'harbour', 'tide_height from harbour'), undefined, translator('de'))).toContain('von');
    });

    it('caps a long tool and server at the same length as any other name', () => {
        const label = mcpAlwaysLabel(mcp('get_the_height_of_every_tide_today', 'the_harbour_master_service_of_whitby', 'get_the_height_of_every_tide_today from the_harbour_master_service_of_whitby'))!;
        expect(label).toContain('…');
        expect(label.split(' from ').every((part) => part.length <= 24)).toBe(true);
    });

    it('is null for a call that is not a connector tool', () => {
        expect(mcpAlwaysLabel(card('write_file', 'write_file on a.txt'))).toBeNull();
    });
});

describe('a connector call relayed as a summary', () => {
    const call = (summary: string) => ({ tool: 'mcp_tide_tide_height', mcpServer: 'tide', mcpTool: 'tide_height', summary }) as unknown as GaiaNotification;

    it('shows only the arguments, not the humanized tool name before them', () => {
        expect(mcpSummaryArgs(call('tide height · harbour: Whitby'))).toBe('harbour: Whitby');
        expect(mcpSummaryArgs(call('tide_height · harbour: Whitby'))).toBe('harbour: Whitby');
        expect(mcpSummaryArgs(call('harbour: Whitby'))).toBe('harbour: Whitby');
    });
});
