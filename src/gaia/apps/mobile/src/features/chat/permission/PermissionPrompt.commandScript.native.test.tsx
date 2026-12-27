// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A command that runs a Python file is allowed on the command and the script it runs. */

import { screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import type { GaiaNotification } from '@webui/types/agent';

import { prompt, shownWhenAllowed, SMALL_LARGE_TEXT, thirty, USUAL, withApprovalPhone } from '@/test-support/approvalPhone';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const COMMAND = 'python3 build_report.py';
const NOTE = "GAIA can't check where this command reads or writes: python3 runs a script file, which GAIA does not read. It can reach files outside the folders this chat may use.";
const SCRIPT = ['import shutil', ...thirty((n) => `print("step ${n}")`)].join('\n');
const runs = (tool: string, script: object, more: Partial<GaiaNotification> = {}) =>
    prompt(tool, { command: COMMAND, _risk_note: NOTE, _script: script }, more);

describeNative.each(['run_shell_command', 'wait_for_condition'])('a command that runs a Python file, through %s', (tool) => {
    withApprovalPhone();

    it.each([
        ['on a usual phone', USUAL],
        ['at 320 by 568 with large text', SMALL_LARGE_TEXT],
    ])('shows both, and waits for the start of the script: %s', async (_, phone) => {
        const { drawn, shown } = await shownWhenAllowed(runs(tool, { text: SCRIPT, hidden_lines: 0 }), phone);
        const lines = drawn.flatMap(({ text }) => text.split('\n'));
        expect(lines).toEqual(expect.arrayContaining([COMMAND, ...SCRIPT.split('\n')]));
        const script = drawn.find(({ text }) => text.split('\n').includes('import shutil'))!;
        expect(shown).not.toBeNull();
        expect(shown).toBeGreaterThanOrEqual(script.top + script.line);
        expect(screen.queryByTestId('perm-cut-short')).toBeNull();
    });

    it.each([
        ['has lines left out', { text: SCRIPT, hidden_lines: 12 }, 'perm-script-more', /12/, /too long to show, so it can't be allowed/],
        ['is missing', { unreadable: 'missing' }, 'perm-script-unreadable', /\S/, /This script can't be read, so it can't be allowed/],
        ['is not text', { unreadable: 'not_text' }, 'perm-script-unreadable', /\S/, /This script can't be read, so it can't be allowed/],
        ['is too large', { unreadable: 'too_large' }, 'perm-script-unreadable', /\S/, /This script can't be read, so it can't be allowed/],
        ['gives a reason the phone does not know', { unreadable: 'locked' }, 'perm-script-unreadable', /\S/, /This script can't be read, so it can't be allowed/],
    ])('can only be denied, and says why, when the script %s', async (_, script, noteId, note, why) => {
        // Without the PC's own mark: the script alone decides.
        const { shown } = await shownWhenAllowed(runs(tool, script, { alwaysScope: 'bash_execute:exact:python3 build_report.py' }), USUAL);
        expect(shown).toBeNull();
        for (const id of ['perm-allow', 'perm-always']) expect(screen.queryByTestId(id)).toBeNull();
        expect(screen.getByTestId('perm-deny')).toBeTruthy();
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(why);
        expect(screen.getByTestId(noteId)).toHaveTextContent(note);
    });

    it('can only be denied when the PC says so, though the script is whole', async () => {
        const { shown } = await shownWhenAllowed(runs(tool, { text: 'print(1)', hidden_lines: 0 }, { argsTruncated: true }), USUAL);
        expect(shown).toBeNull();
        expect(screen.queryByTestId('perm-allow')).toBeNull();
        expect(screen.getByTestId('perm-cut-short')).toBeTruthy();
    });

    it('says a script is empty', async () => {
        await shownWhenAllowed(runs(tool, { text: '\n', hidden_lines: 0 }), USUAL);
        expect(screen.getByTestId('perm-script-empty')).toBeTruthy();
    });
});
