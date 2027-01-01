// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// @vitest-environment node

/** Which script cards may be allowed, by the cases the relay's own test reads, with the switch off and on. */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GaiaNotification } from '../../types/agent';
import { cutNoteKey, cutShort, offeredScope, uncheckedNoteKey } from '../permissionPrompts.core';

const held = vi.hoisted(() => ({ on: false }));
vi.mock('../scriptSwitch.core', () => ({ get ENVIRONMENT_SCRIPT_ALLOWS_ONCE() { return held.on; } }));
afterEach(() => { held.on = false; });

const { cases } = JSON.parse(readFileSync(path.resolve(__dirname, '../../../../../../../tests/fixtures/script_card_cases.json'), 'utf8')) as {
  cases: Array<{ name: string; script: unknown; sent?: unknown; allowed: 'always' | 'switch' | 'never'; says?: string }>;
};
const card = (script: unknown, more: Partial<GaiaNotification> = {}) =>
  ({ type: 'permission_request', tool: 'run_shell_command', toolArgs: { command: 'python3 build.py', _script: script }, alwaysScope: 'python3 build.py', ...more }) as GaiaNotification;

describe.each([false, true])('script cards with the switch %s', (on) => {
  it.each(cases)('$name', ({ script: read, sent, allowed, says }) => {
    const script = sent ?? read;
    held.on = on;
    const may = allowed === 'always' || (on && allowed === 'switch');
    expect(cutShort(card(script))).toBe(!may);
    expect(cutNoteKey(card(script))).toBe(may ? null : says);
    expect(cutNoteKey(card(script)) === null).toBe(may);
    expect(uncheckedNoteKey(card(script))).toBe(may && allowed === 'switch' ? 'prompt.scriptUncheckedAllow' : null);
    expect(offeredScope(card(script))).toBeUndefined();
  });

  it('keeps a card the PC marked deny only', () => {
    held.on = on;
    const marked = card({ text: 'print(1)', hidden_lines: 0, unsure: true, unsure_reason: 'environment' }, { argsTruncated: true });
    expect(cutNoteKey(marked)).toBe('prompt.scriptUnchecked');
    expect(uncheckedNoteKey(marked)).toBeNull();
  });
});
