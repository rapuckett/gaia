// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// @vitest-environment node

/** Every gated tool asks in a whole sentence of its own; a new gated tool can't ship with a raw id. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { enMessages } from '../../i18n/locales/en';
import { translator } from '../../i18n/translator';
import type { GaiaNotification } from '../../types/agent';
import { imageNoteText, imageReader, mailBccOnly, mailFieldEmpty, permissionPromptText, PLAIN_TITLES, plainTitleKey, splitMailHeader, unlistedToolName } from '../permissionPrompts.core';

const root = path.resolve(__dirname, '../../../../../../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

/** The quoted names in a Python set literal, its comment lines left out. */
function pythonSet(source: string, start: string): string[] {
  const from = source.indexOf(start);
  const body = source.slice(from, source.indexOf('}', from)).split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');
  return [...body.matchAll(/"([a-z_/-]+)"/g)].map((m) => m[1]);
}

const gaiapyGated = pythonSet(read('hub/agents/gaia/python/gaia_reference/agent.py'), 'CONFIRMATION_REQUIRED_TOOLS: ClassVar[frozenset] = frozenset(');
const baseGated = pythonSet(read('src/gaia/agents/base/agent.py'), 'TOOLS_REQUIRING_CONFIRMATION = {');
const cppGated: string[] = JSON.parse(read('tests/fixtures/gaiacpp_tools.json')).gated;
const gated = [...new Set([...baseGated, ...gaiapyGated, ...cppGated])].sort();

const ask = (tool: string, over: Partial<GaiaNotification> = {}) =>
  permissionPromptText({ type: 'permission_request', tool, ...over } as GaiaNotification).heading;

describe('whole-sentence approval titles', () => {
  it('reads the gated tool lists it checks', () => {
    expect(baseGated).toContain('run_shell_command');
    expect(gaiapyGated).toContain('install_skill');
    expect(cppGated).toContain('bash_execute');
  });

  it.each(gated)('%s has a title key of its own', (tool) => {
    const key = PLAIN_TITLES[tool];
    expect(key, `${tool} needs a prompt.title.<tool> entry in PLAIN_TITLES`).toBeDefined();
    expect(enMessages[key as keyof typeof enMessages]).toMatch(/\?$/);
  });

  it.each(gated)('%s asks a sentence with no tool id in any language', (tool) => {
    for (const locale of ['en', 'de', 'ar', 'es-419', 'pt-BR'] as const) {
      const heading = permissionPromptText({ type: 'permission_request', tool } as GaiaNotification, translator(locale)).heading;
      expect(heading).not.toContain(tool);
      expect(heading).not.toMatch(/\{|_/);
    }
  });

  it('keeps the other tools of the sheet covered, mail and calendar included', () => {
    for (const tool of ['send_now', 'send-email/send_now', 'calendar/create_calendar_event', 'calendar/update_calendar_event', 'calendar/cancel_calendar_event', 'browser_press', 'browser_batch', 'download_file', 'delete_automation']) {
      expect(PLAIN_TITLES[tool], tool).toBeDefined();
    }
  });

  it('words each tool as the sheet does', () => {
    expect(ask('run_shell_command')).toBe('Run this command?');
    expect(ask('bash_execute')).toBe('Run this command?');
    expect(ask('write_file')).toBe('Save this file?');
    expect(ask('edit_file')).toBe('Change this file?');
    expect(ask('forget_everything')).toBe('Erase everything GAIA remembers about you?');
    expect(ask('browser_click')).toBe('Do this on the page?');
    expect(ask('send_now')).toBe('Send this email now?');
  });

  it('puts no tool id into the title of an unlisted tool and says so', () => {
    expect(plainTitleKey('frob_widget')).toBe('prompt.title.unknownTool');
    expect(ask('frob_widget', { toolLabel: 'frobbing' })).toBe('Allow GAIA to use this tool?');
  });

  it('keeps the existing plural titles for several files', () => {
    const t = translator('en');
    expect(t.plural('prompt.files.title', 1, { n: 1 })).toBe('Save 1 new file?');
    expect(t.plural('prompt.files.title', 6, { n: 6 })).toBe('Save 6 new files?');
  });
});

describe('a connector tool asks with the server named', () => {
  const mcp = { tool: 'mcp_tide_tide_height', mcpServer: 'tide', mcpServerLabel: 'Tide Tables', mcpTool: 'tide_height' };

  it('uses the connector sentence, never the packed id', () => {
    expect(ask(mcp.tool, mcp)).toBe('Let GAIA use Tide Tables?');
    expect(permissionPromptText({ type: 'permission_request', ...mcp } as GaiaNotification).question).toBe('GAIA needs your OK before Tide Tables runs tide height.');
  });

  it('keeps a long server name whole in the title and the question', () => {
    const long = 'Harbour Authority Tide Tables And Marine Forecasts';
    const { heading, question } = permissionPromptText({ type: 'permission_request', ...mcp, mcpServerLabel: long } as GaiaNotification);
    expect(heading).toBe(`Let GAIA use ${long}?`);
    expect(question).toContain(long);
  });
});

describe('the rows a card adds under its title', () => {
  const named = (tool: string | undefined, over: Partial<GaiaNotification> = {}) => unlistedToolName({ type: 'permission_request', tool, ...over } as GaiaNotification);

  it('names only a tool with no title of its own', () => {
    expect(named('frob_widget')).toBe('frob_widget');
    expect(named('frob_widget', { toolLabel: 'frobbing' })).toBe('frobbing');
    for (const tool of ['run_shell_command', 'allow_path_access', 'trust_project_folder', 'mcp_tide_tide_height', undefined]) expect(named(tool), tool).toBeNull();
    expect(named('write_files', { toolArgs: { folder: '/srv', files: [{ path: '/srv/a.md', content: 'x' }] } })).toBeNull();
  });

  it('calls a To or Cc empty only when nothing is in it', () => {
    expect(['', '  '].every((value) => mailFieldEmpty('To', value) && mailFieldEmpty('Cc', value))).toBe(true);
    expect(mailFieldEmpty('Bcc', '')).toBe(false);
    expect(mailFieldEmpty('To', '\ufeff')).toBe(false);
    expect(mailFieldEmpty('To', 'ana@example.com')).toBe(false);
  });

  it('knows a send that reaches people by Bcc alone', () => {
    const bccOnly = (header: string) => mailBccOnly(splitMailHeader(`${header}\nSubject: Hi\n\nHello`)!);
    expect(bccOnly('To: \nCc: \nBcc: cy@example.com')).toBe(true);
    expect(bccOnly('To: \nBcc: cy@example.com')).toBe(true);
    expect(bccOnly('To: ana@example.com\nBcc: cy@example.com')).toBe(false);
    expect(bccOnly('To: \nCc: ben@example.com\nBcc: cy@example.com')).toBe(false);
    expect(bccOnly('To: \nBcc: ')).toBe(false);
  });
});

describe("the question about an image GAIA opened, from the PC's own words", () => {
  const { cards } = JSON.parse(read('tests/fixtures/image_consent_cases.json')) as { cards: Array<{ shown: string | null; summary: string; note: string }> };
  const request = ({ summary, note }: { summary: string; note: string }) =>
    ({ type: 'permission_request', tool: 'send_image_to_cloud', summary, toolArgs: { path: '/a.png', question: 'What is it?', _risk_note: note } }) as unknown as GaiaNotification;

  it.each(cards)('names $shown in every language, or nobody', (card) => {
    const reader = imageReader(request(card));
    expect(reader).toEqual(card.shown ? { provider: card.shown } : 'unknown');
    for (const locale of ['en', 'de', 'ar', 'es-419', 'pt-BR'] as const) {
      const t = translator(locale);
      const { heading } = permissionPromptText(request(card), t);
      const note = imageNoteText(reader, t, (s) => s);
      for (const line of [heading, note]) {
        if (card.shown) expect(line).toContain(card.shown);
        else expect(line).not.toMatch(/Fireworks|AMD|\{/);
      }
    }
  });

  it('is no such question for any other tool', () => {
    expect(imageReader({ ...request(cards[0]), tool: 'analyze_image' })).toBeNull();
  });
});
