// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { translator } from '../../i18n/translator';
import type { GaiaNotification } from '../../types/agent';
import {
  alwaysScopeText, alwaysScopeWith, APPROVAL_ARM_CAP_MS, APPROVAL_ARM_MS, APPROVAL_MOVE_PX, armDelay, buttonsMoved,
  recipientArgs,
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
