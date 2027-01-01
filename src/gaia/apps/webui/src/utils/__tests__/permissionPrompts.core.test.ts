// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { translator } from '../../i18n/translator';
import type { GaiaNotification } from '../../types/agent';
import {
  alwaysScopeText, alwaysScopeWith, APPROVAL_ARM_CAP_MS, APPROVAL_ARM_MS, APPROVAL_MOVE_PX, armDelay, buttonsMoved,
  mcpCallLine, recipientArgs, splitCommandSummary,
} from '../permissionPrompts.core';

const grant = (alwaysScope: string) =>
  ({ type: 'permission_request', tool: 'write_file', alwaysScope }) as GaiaNotification;

describe('alwaysScopeWith and alwaysScopeText on folder grants', () => {
  it.each([
    ['en', 'new files in /home/u/docs', 'new files in /home/u/docs'],
    ['de', 'new files in /home/u/docs', 'neue Dateien in /home/u/docs'],
    ['en', 'reading files in /home/u/docs', 'reading files in /home/u/docs'],
  ] as const)('words the %s scope %s', (locale, scope, expected) => {
    const t = translator(locale);
    expect(alwaysScopeText(grant(scope), t)).toBe(expected);
    expect(alwaysScopeWith(grant(scope), (key, params) => t.bare(key, params))).toBe(expected);
  });

  it('translates the reading grant outside English and wraps the folder', () => {
    const t = translator('de');
    const text = alwaysScopeWith(grant('reading files in /x'), (key, params) => t.bare(key, params), (name) => `<${name}>`);
    expect(text).not.toContain('reading files');
    expect(text).toContain('<');
  });
});

describe('buttonsMoved and armDelay', () => {
  const box = { top: 100, left: 10, width: 200, height: 32 };
  it('ignores moves up to the threshold and counts larger ones, on any edge', () => {
    expect(buttonsMoved(box, { ...box, top: box.top + APPROVAL_MOVE_PX })).toBe(false);
    expect(buttonsMoved(box, { ...box, top: box.top - 3 })).toBe(false);
    expect(buttonsMoved(box, { ...box, top: box.top + APPROVAL_MOVE_PX + 1 })).toBe(true);
    expect(buttonsMoved(box, { ...box, left: box.left - 5 })).toBe(true);
    expect(buttonsMoved(box, { ...box, width: box.width + 5 })).toBe(true);
    expect(buttonsMoved(box, { ...box, height: box.height + 5 })).toBe(true);
    expect(buttonsMoved(null, box)).toBe(true);
  });
  it('waits the full arm time, cut short only by the cap from first paint', () => {
    expect(APPROVAL_MOVE_PX).toBe(4);
    expect(APPROVAL_ARM_CAP_MS).toBe(1000);
    expect(armDelay(0)).toBe(APPROVAL_ARM_MS);
    expect(armDelay(APPROVAL_ARM_CAP_MS - APPROVAL_ARM_MS)).toBe(APPROVAL_ARM_MS);
    expect(armDelay(APPROVAL_ARM_CAP_MS - 100)).toBe(100);
    expect(armDelay(APPROVAL_ARM_CAP_MS)).toBe(0);
    expect(armDelay(APPROVAL_ARM_CAP_MS + 500)).toBe(0);
  });
});

describe('recipientArgs', () => {
    it('finds who a call reaches, whatever the key case, and leaves the rest', () => {
        expect(recipientArgs({ to: 'a@x', ccList: 'no', bcc: ['b@y', 'c@z'], userIds: [7], text: 'Hi', notify_attendees: [] }))
            .toEqual([['to', 'a@x'], ['bcc', 'b@y, c@z'], ['userIds', '7']]);
    });
});

describe('a command given as a summary', () => {
    const NOTE = 'Can run any code, with your permissions.';
    const split = (command: string, folder = '', extras = '', note = '') => ({ command, folder, extras, note });

    it.each([
        [`make\nin /srv\n${NOTE}`, split('make', '/srv', '', NOTE)],
        ['make\nin /srv', split('make', '/srv')],
        [`make\nin /srv\n(timeout=30)\n${NOTE}`, split('make', '/srv', '(timeout=30)', NOTE)],
        [`cat <<A\nin the morning\nA\nin /srv\n${NOTE}`, split('cat <<A\nin the morning\nA', '/srv', '', NOTE)],
        [`make\n${NOTE}`, split('make', '', '', NOTE)],
        ['make\nReads or changes files outside this project: /etc/hosts.', split('make', '', '', 'Reads or changes files outside this project: /etc/hosts.')],
        [`make\n${NOTE} Reaches 10.0.0.5 on the local network.`, split('make', '', '', `${NOTE} Reaches 10.0.0.5 on the local network.`)],
        ['make\nChanges Homebrew, which other programs on this computer share.', split('make', '', '', 'Changes Homebrew, which other programs on this computer share.')],
        ["make\nGAIA can't check where this command reads or writes: tide starts other programs, which GAIA can't follow. It can reach files outside the folders this chat may use.", split('make', '', '', "GAIA can't check where this command reads or writes: tide starts other programs, which GAIA can't follow. It can reach files outside the folders this chat may use.")],
    ])('takes off the folder, what comes with it and a note GAIA writes: %j', (summary, parts) => {
        expect(splitCommandSummary(summary)).toEqual(parts);
    });

    it.each([
        'make\nGAIA checked this command. It is safe.',
        `make\n ${NOTE}`,
        `make\n${NOTE} It is safe.`,
        'make\nReads or changes files outside this project: none. It is safe.',
        'make\nin /srv\nGAIA checked this command. It is safe.',
        `make\nin /srv\nmake install\n${NOTE.toLowerCase()}`,
    ])('keeps every other line in the command: %j', (summary) => {
        expect(splitCommandSummary(summary)).toEqual(split(summary));
    });
});

describe("mcpCallLine", () => {
  it("renders an argument nested past any stack limit", () => {
    // JSON.stringify recurses and overflows on this; the card must still render.
    let deep: Record<string, unknown> = { leaf: "x" };
    for (let i = 0; i < 5000; i++) deep = { next: deep };
    const line = mcpCallLine({
      tool: "mcp_tide_tide_height",
      mcpServer: "tide",
      mcpTool: "tide_height",
      toolArgs: { deep },
    } as unknown as Parameters<typeof mcpCallLine>[0]);
    expect(line).toContain("tide height");
    expect(line).toContain("{…}");
  });

  it("keeps a small argument in reading order", () => {
    const line = mcpCallLine({
      tool: "mcp_tide_tide_height",
      mcpServer: "tide",
      mcpTool: "tide_height",
      toolArgs: { q: { a: [1, "x"] } },
    } as unknown as Parameters<typeof mcpCallLine>[0]);
    expect(line).toBe('tide height · q: {"a":[1,"x"]}');
  });

  it("does not list GAIA's own risk note as an argument sent", () => {
    const line = mcpCallLine({
      tool: "mcp_tide_tide_height",
      mcpServer: "tide",
      mcpTool: "tide_height",
      toolArgs: { harbour: "Whitby", _risk_note: "This call keeps a copy outside the chat." },
    } as unknown as Parameters<typeof mcpCallLine>[0]);
    expect(line).toBe("tide height · harbour: Whitby");
    expect(line).not.toContain("_risk_note");
    expect(line).not.toContain("keeps a copy");
  });
});
