// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A command that runs a Python file is allowed on the command and the script it runs. */

import { screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';

import type { GaiaNotification } from '@webui/types/agent';

import { prompt, shownWhenAllowed, SMALL_LARGE_TEXT, thirty, USUAL, withApprovalPhone } from '@/test-support/approvalPhone';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const mockSwitch = { on: false };
jest.mock('@webui/utils/scriptSwitch.core', () => ({ get ENVIRONMENT_SCRIPT_ALLOWS_ONCE() { return mockSwitch.on; } }));
afterEach(() => { mockSwitch.on = false; });

const COMMAND = 'python3 build_report.py';
const NOTE = "GAIA can't check where this command reads or writes: python3 runs a script file, which GAIA does not read. It can reach files outside the folders this chat may use.";
const SCRIPT = ['import shutil', ...thirty((n) => `print("step ${n}")`)].join('\n');
const runs = (tool: string, script: unknown, more: Partial<GaiaNotification> = {}) =>
    prompt(tool, { command: COMMAND, _risk_note: NOTE, _script: script }, more);

const CANT_READ = /This script can't be read, so it can't be allowed/;
const UNSURE = /GAIA can't be sure which file this command runs, or what Python loads with it, so you can't allow it here\. You can run it yourself on your PC\./;
const CHANGED_VARIABLE = /An earlier command in this chat changed the variable \S*LD_PRELOAD\S*, which can change what Python loads, so you can't allow this here\. To undo that, start a new chat or ask GAIA to reset its shell session\./;
const ENVIRONMENT = { unsure: true, unsure_reason: 'environment' };
const SCRIPT_UNCHECKED = /GAIA can't check everything this script would run, so you can't allow it here\. You can run it yourself on your PC\./;
const COMMAND_UNCHECKED = /GAIA can't check everything this command would run, so you can't allow it here\. You can run it yourself on your PC\./;
const TRUST = /This can run any code with your permissions, and GAIA can't check everything it would run\. Allow it only if you trust this project\./;
const NOT_HERE = /This script can't be allowed from here, so it can only be denied/;
const LASTING = { alwaysScope: 'bash_execute:exact:python3 build_report.py', alwaysLabel: 'python3 build_report.py', changesScope: 'changes to files in /Users/Shared/Projects' };
const LASTING_IDS = ['perm-always', 'perm-everywhere', 'perm-more'];

describeNative.each(['run_shell_command', 'bash_execute', 'wait_for_condition'])('a command that runs a Python file, through %s', (tool) => {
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
        ['has a reason every object has', { unreadable: 'constructor' }, 'perm-script-unreadable', /\S/, CANT_READ],
        ['comes with no text and no reason', {}, 'perm-script-unreadable', /\S/, CANT_READ],
        ['comes as a list', ['print(1)'], 'perm-script-unreadable', /\S/, CANT_READ],
        ['comes as plain text', 'print(1)', 'perm-script-unreadable', /\S/, CANT_READ],
        ['comes as null', null, 'perm-script-unreadable', /\S/, CANT_READ],
        ['has text that is not text', { text: 7, hidden_lines: 0 }, 'perm-script-unreadable', /\S/, CANT_READ],
        ['does not say how much is hidden', { text: SCRIPT }, 'perm-script-unreadable', /\S/, CANT_READ],
        ['counts its hidden lines in words', { text: SCRIPT, hidden_lines: '12' }, 'perm-script-unreadable', /\S/, CANT_READ],
        ['hides fewer than no lines', { text: SCRIPT, hidden_lines: -1 }, 'perm-script-unreadable', /\S/, CANT_READ],
        ['has both a text and a reason', { text: SCRIPT, hidden_lines: 0, unreadable: 'missing' }, 'perm-script-unreadable', /\S/, CANT_READ],
        ['is not certain', { unreadable: 'unreadable', unsure: true }, 'perm-cut-short', /\S/, UNSURE],
        ['is not certain, though it has a text', { text: SCRIPT, hidden_lines: 0, unsure: true }, 'perm-cut-short', /\S/, UNSURE],
        ['is uncertain for a reason the phone does not know', { text: SCRIPT, hidden_lines: 0, unsure: true, unsure_reason: 'later' }, 'perm-cut-short', /\S/, UNSURE],
        ['is not certain because of a variable the chat changed', { unreadable: 'unreadable', unsure: true, unsure_reason: 'file', unsure_variable: 'LD_PRELOAD' }, 'perm-cut-short', /LD_PRELOAD/, CHANGED_VARIABLE],
        ['is not certain because of something that is no variable\'s name', { unreadable: 'unreadable', unsure: true, unsure_reason: 'file', unsure_variable: 'FOO=1' }, 'perm-cut-short', /\S/, UNSURE],
        ['may load other code', { text: SCRIPT, hidden_lines: 0, ...ENVIRONMENT }, 'perm-cut-short', /\S/, SCRIPT_UNCHECKED],
        ['names no file and may load other code', ENVIRONMENT, 'perm-cut-short', /\S/, COMMAND_UNCHECKED],
        ['is whole and may only be denied here', { text: SCRIPT, hidden_lines: 0, deny_only: true }, 'perm-cut-short', /\S/, NOT_HERE],
        ['has lines left out and may only be denied here', { text: SCRIPT, hidden_lines: 12, deny_only: true }, 'perm-script-more', /12/, /too long to show/],
        ['is missing and may only be denied here', { unreadable: 'missing', deny_only: true }, 'perm-script-unreadable', /\S/, CANT_READ],
    ])('can only be denied, and says why, when the script %s', async (_, script, noteId, note, why) => {
        // Without the PC's own mark: the script alone decides.
        const { shown } = await shownWhenAllowed(runs(tool, script, LASTING), USUAL, jest.fn());
        expect(shown).toBeNull();
        for (const id of ['perm-allow', ...LASTING_IDS]) expect(screen.queryByTestId(id)).toBeNull();
        expect(screen.getByTestId('perm-deny')).toBeTruthy();
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(why);
        // A file in doubt has one reason, said once.
        if (noteId === 'perm-cut-short') expect(screen.queryByTestId('perm-script-unreadable')).toBeNull();
        expect(screen.queryByTestId('perm-code-risk')).toBeNull();
        expect(screen.getByTestId(noteId)).toHaveTextContent(note);
    });

    it('is allowed once with a warning when it may load other code, while the switch is on', async () => {
        mockSwitch.on = true;
        const { shown } = await shownWhenAllowed(runs(tool, { text: SCRIPT, hidden_lines: 0, ...ENVIRONMENT }, LASTING), USUAL, jest.fn());
        expect(shown).not.toBeNull();
        expect(screen.getByTestId('perm-allow')).toBeTruthy();
        expect(screen.getByTestId('perm-script-unchecked')).toHaveTextContent(TRUST);
        expect(screen.queryByTestId('perm-cut-short')).toBeNull();
        expect(screen.queryByTestId('perm-code-risk')).toBeNull();
        for (const id of LASTING_IDS) expect(screen.queryByTestId(id)).toBeNull();
    });

    it.each([
        ['only where the command may reach, beside a whole script', { text: SCRIPT, hidden_lines: 0, ...ENVIRONMENT }, /^This command can reach files outside the folders this chat may use\.$/],
        ['the reason too, beside a script cut short', { text: SCRIPT, hidden_lines: 4 }, /which GAIA does not read/],
        ['the reason too, for a script that can\'t be read', { unreadable: 'missing' }, /which GAIA does not read/],
        ['the reason too, for a file in doubt', { text: SCRIPT, hidden_lines: 0, unsure: true, unsure_reason: 'file' }, /which GAIA does not read/],
    ])('says %s', async (_, script, said) => {
        mockSwitch.on = true;
        await shownWhenAllowed(runs(tool, script), USUAL, jest.fn());
        expect(screen.getByTestId('perm-risk-note')).toHaveTextContent(said);
    });

    it.each([
        ['as information', NOTE, false],
        ['as a warning', 'Changes files or repository state where it runs.', true],
    ])('shows the PC\'s own note beside the warning %s', async (_, note, amber) => {
        mockSwitch.on = true;
        await shownWhenAllowed(prompt(tool, { command: COMMAND, _risk_note: note, _script: { text: SCRIPT, hidden_lines: 0, ...ENVIRONMENT } }), USUAL, jest.fn());
        const color = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style).color;
        expect(color('perm-risk-note')).toBeTruthy();
        expect(color('perm-risk-note') === color('perm-script-unchecked')).toBe(amber);
    });

    it.each([[true, 'perm-script-unchecked'], [false, 'perm-cut-short']])('says once that it can run any code, though the PC says so too (switch %s)', async (on, noteId) => {
        mockSwitch.on = on;
        await shownWhenAllowed(prompt(tool, { command: COMMAND, _risk_note: 'Can run any code, with your permissions.', _script: { text: SCRIPT, hidden_lines: 0, ...ENVIRONMENT } }), USUAL, jest.fn());
        expect(screen.getByTestId(noteId)).toBeTruthy();
        for (const id of ['perm-risk-note', 'perm-code-risk']) expect(screen.queryByTestId(id)).toBeNull();
    });

    it('stays deny only with no file named, though the switch is on', async () => {
        mockSwitch.on = true;
        const { shown } = await shownWhenAllowed(runs(tool, ENVIRONMENT), USUAL);
        expect(shown).toBeNull();
        expect(screen.queryByTestId('perm-allow')).toBeNull();
        expect(screen.getAllByText(COMMAND_UNCHECKED)).toHaveLength(1);
    });

    it('says once why GAIA is not certain', async () => {
        await shownWhenAllowed(runs(tool, { unreadable: 'unreadable', unsure: true }, { argsTruncated: true }), USUAL);
        expect(screen.getAllByText(UNSURE)).toHaveLength(1);
        expect(screen.queryByTestId('perm-script-unreadable')).toBeNull();
    });

    it.each([['once', {}], ['with a lasting answer sent along', LASTING]])('is allowed for this run only: %s', async (_, more) => {
        const { shown } = await shownWhenAllowed(runs(tool, { text: SCRIPT, hidden_lines: 0 }, more), USUAL, jest.fn());
        expect(shown).not.toBeNull();
        expect(screen.getByTestId('perm-allow')).toBeTruthy();
        expect(screen.getByTestId('perm-deny')).toBeTruthy();
        for (const id of LASTING_IDS) expect(screen.queryByTestId(id)).toBeNull();
        expect(screen.queryByText(/Always allow|every chat/i)).toBeNull();
    });

    it('offers the lasting answer on the same command with no script', async () => {
        await shownWhenAllowed(prompt(tool, { command: COMMAND }, LASTING), USUAL, jest.fn());
        for (const id of LASTING_IDS) expect(screen.getByTestId(id)).toBeTruthy();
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

describeNative('a command the PC offers no lasting answer on', () => {
    withApprovalPhone();

    it.each([
        ['python3 -m http.server 8000', {}],
        ["python3 -c 'print(1)'", {}],
        ["python3 -c 'print(1)'", { alwaysLabel: LASTING.alwaysLabel, changesScope: LASTING.changesScope }],
    ])('is allowed once or denied: %s %j', async (command, more) => {
        const { shown } = await shownWhenAllowed(prompt('run_shell_command', { command }, more), USUAL, jest.fn());
        expect(shown).not.toBeNull();
        expect(screen.getByTestId('perm-allow')).toBeTruthy();
        expect(screen.getByTestId('perm-deny')).toBeTruthy();
        for (const id of LASTING_IDS) expect(screen.queryByTestId(id)).toBeNull();
        expect(screen.queryByText(/Always allow|every chat/i)).toBeNull();
    });
});

describeNative('a request marked deny only on any other tool', () => {
    withApprovalPhone();

    it('can only be denied', async () => {
        const { shown } = await shownWhenAllowed(prompt('mcp_run_task', { name: 'tidy', _script: { text: 'print(1)', hidden_lines: 0, deny_only: true } }, { alwaysScope: 'mcp_run_task' }), USUAL);
        expect(shown).toBeNull();
        for (const id of ['perm-allow', 'perm-always']) expect(screen.queryByTestId(id)).toBeNull();
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(NOT_HERE);
    });
});
