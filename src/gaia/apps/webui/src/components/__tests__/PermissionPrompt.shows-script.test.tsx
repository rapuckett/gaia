// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// "Allow running python file?" names a file, and a path says nothing about what
// the file does. The card shows the script as the run_python card shows its
// code; a script it can't show whole, or at all, can only be denied.

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import { useChatStore } from '../../stores/chatStore';
import { shownScript, showsWholeScript } from '../../utils/permissionPrompts.core';
import type { GaiaNotification } from '../../types/agent';

const held = vi.hoisted(() => ({ on: false }));
vi.mock('../../utils/scriptSwitch.core', () => ({ get ENVIRONMENT_SCRIPT_ALLOWS_ONCE() { return held.on; } }));

const originalRespond = useNotificationStore.getState().respondToPermission;
const PATH = 'C:\\Users\\me\\AppData\\Local\\Temp\\gaia-scratch-e521\\build_recon.py';

function show(script: unknown, tool = 'execute_python_file', argsTruncated?: boolean) {
    const request: GaiaNotification = {
        id: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1',
        agentName: 'GAIA', title: 'Allow running python file?', message: '', timestamp: 1,
        read: false, dismissed: false, priority: 'high', tool, argsTruncated,
        toolArgs: script === undefined ? { file_path: PATH } : { file_path: PATH, _script: script },
    };
    useNotificationStore.getState().addNotification(request);
    render(<PermissionPrompt sessionId="chat-1" />);
    return screen.getByRole('alertdialog');
}

beforeEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: vi.fn() });
    useChatStore.setState({ locale: 'en' });
});
afterEach(() => {
    held.on = false;
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
    useChatStore.setState({ locale: 'en' });
});

describe('the card that asks to run a Python file', () => {
    it('shows the script under its path', () => {
        const card = show({ text: 'import shutil\nshutil.rmtree("out")', hidden_lines: 0 });
        expect(card).toHaveTextContent('build_recon.py');
        expect(screen.getByTestId('perm-code').textContent).toBe('import shutil\nshutil.rmtree("out")');
        expect(screen.queryByTestId('perm-cut-short')).toBeNull();
        expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument();
    });

    it('shows a long script whole, like run_python code, with no toggle', () => {
        const lines = Array.from({ length: 40 }, (_, i) => `step_${i}()`);
        show({ text: lines.join('\n'), hidden_lines: 0 });
        expect(screen.getByTestId('perm-code').textContent).toContain('step_39()');
        expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
    });

    it('offers only Deny on a script past the shown cap, with no separate count', () => {
        const card = show({ text: 'a = 1\nb = 2', hidden_lines: 250 });
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(
            "Part of this request is too long to show, so it can't be allowed. Deny it and ask GAIA to do it in smaller steps.",
        );
        expect(card).not.toHaveTextContent('250');
        expect(screen.queryByRole('button', { name: /Allow|Always/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    });

    it('says why after the script and Show details, with no scroll caption', () => {
        const card = show({ text: 'a = 1\nb = 2', hidden_lines: 250 }, 'execute_python_file', true);
        const note = screen.getByTestId('perm-cut-short');
        for (const above of [screen.getByTestId('perm-code'), screen.getByRole('button', { name: 'Show details' })]) {
            expect(note.compareDocumentPosition(above) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
        }
        expect(note.compareDocumentPosition(screen.getByRole('button', { name: 'Deny' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(card.querySelector('.perm-card-head')).not.toContainElement(note);
        expect(screen.queryByTestId('perm-more-below')).toBeNull();
    });

    it('shows a hidden character in the script as a code, with the note', () => {
        show({ text: 'run("rm\u202E -rf")', hidden_lines: 0 });
        const code = screen.getByTestId('perm-code').textContent ?? '';
        expect(code).toContain('rm[U+202E] -rf');
        expect(code).not.toContain('\u202E');
        expect(screen.getByTestId('perm-hidden-note')).toBeInTheDocument();
    });

    it.each([
        ['missing', false], ['not_text', false], ['too_large', false], ['unreadable', false],
        ['a reason this build has not heard of', false], ['missing', true],
    ])('says a %s script can\'t be read (flagged cut: %s), and offers only Deny', (unreadable, flagged) => {
        show({ unreadable }, 'execute_python_file', flagged || undefined);
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(
            "This script can't be read, so it can't be allowed. Deny it and ask GAIA to check the file.",
        );
        expect(screen.queryByTestId('perm-more-below')).toBeNull();
        expect(screen.queryByTestId('perm-code')).toBeNull();
        expect(screen.queryByRole('button', { name: /Allow|Always/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    });

    it('says an empty script is empty', () => {
        show({ text: '\n', hidden_lines: 0 });
        expect(screen.getByTestId('perm-script-empty')).toHaveTextContent('This file is empty.');
        expect(screen.queryByTestId('perm-code')).toBeNull();
    });

    it('keeps the script out of the raw details, where it would be shown twice', () => {
        const card = show({ text: 'print("once")', hidden_lines: 0 });
        fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
        expect(card.textContent?.split('print("once")').length).toBe(2);
        expect(screen.getByTestId('perm-details')).not.toHaveTextContent('print("once")');
        expect(screen.getByTestId('perm-details')).toHaveTextContent('"file_path"');
    });

    it('takes a script only from GAIA, on the tool that runs a file', () => {
        show({ text: 'print("not for this tool")', hidden_lines: 0 }, 'write_file');
        expect(screen.queryByTestId('perm-code')).toBeNull();
    });

    it('says it in Arabic', () => {
        useChatStore.setState({ locale: 'ar' });
        show({ text: 'a = 1', hidden_lines: 3 });
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent('لا يمكن السماح');
    });
});

describe('the card for a command that runs a Python file', () => {
    function showCommand(script: unknown, argsTruncated?: boolean, alwaysScope?: string, note?: string) {
        const request: GaiaNotification = {
            id: 'perm-2', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1',
            agentName: 'GAIA', title: 'Allow running a command?', message: '', timestamp: 1,
            read: false, dismissed: false, priority: 'high', tool: 'run_shell_command', argsTruncated, alwaysScope,
            toolArgs: { command: 'python3 build_recon.py', _script: script, ...(note ? { _risk_note: note } : {}) },
        };
        useNotificationStore.getState().addNotification(request);
        render(<PermissionPrompt sessionId="chat-1" />);
        return screen.getByRole('alertdialog');
    }

    it('shows the command and the script it runs', () => {
        const card = showCommand({ text: 'import shutil\nshutil.rmtree("out")', hidden_lines: 0 });
        expect(card).toHaveTextContent('python3 build_recon.py');
        expect(screen.getByTestId('perm-code').textContent).toBe('import shutil\nshutil.rmtree("out")');
        expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument();
    });

    it('offers only Deny when the script is missing', () => {
        showCommand({ unreadable: 'missing' }, true);
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent("This script can't be read");
        expect(screen.queryByRole('button', { name: /Allow|Always/ })).toBeNull();
    });

    it('says it can only be denied when GAIA can\'t tell which file runs', () => {
        showCommand({ unreadable: 'unreadable', unsure: true }, true);
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(
            "GAIA can't be sure which file this command runs, or what Python loads with it, so you can't allow it here. You can run it yourself on your PC.",
        );
        expect(screen.queryByText(/couldn't read this file|can't be read/)).toBeNull();
        expect(screen.queryByTestId('perm-code')).toBeNull();
        expect(screen.queryByRole('button', { name: /Allow|Always/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    });

    it('names the variable the chat changed, and offers only Deny', () => {
        showCommand({ unreadable: 'unreadable', unsure: true, unsure_reason: 'file', unsure_variable: 'LD_PRELOAD' }, true);
        const note = screen.getByTestId('perm-cut-short');
        expect(note).toHaveTextContent(
            "An earlier command in this chat changed the variable LD_PRELOAD, which can change what Python loads, so you can't allow this here. To undo that, start a new chat or ask GAIA to reset its shell session.",
        );
        expect(note.querySelector('bdi[dir="ltr"]')).toHaveTextContent('LD_PRELOAD');
        expect(screen.getAllByRole('note')).toHaveLength(1);
        expect(screen.queryByRole('button', { name: /Allow|Always/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    });

    it('says under the script that GAIA can\'t check everything it would run', () => {
        showCommand({ text: 'print(1)', hidden_lines: 0, unsure: true, unsure_reason: 'environment' }, true);
        const note = screen.getByTestId('perm-cut-short');
        expect(note).toHaveTextContent(
            "GAIA can't check everything this script would run, so you can't allow it here. You can run it yourself on your PC.",
        );
        expect(note.compareDocumentPosition(screen.getByTestId('perm-code')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Allow|Always/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    });

    it('allows that script once, with a warning, while the switch is on', () => {
        held.on = true;
        showCommand({ text: 'print(1)', hidden_lines: 0, unsure: true, unsure_reason: 'environment' }, undefined, 'bash_execute:cmd:python3');
        expect(screen.getByTestId('perm-script-unchecked')).toHaveTextContent(
            "This can run any code with your permissions, and GAIA can't check everything it would run. Allow it only if you trust this project.",
        );
        expect(screen.getAllByRole('note')).toHaveLength(1);
        expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Always/ })).toBeNull();
    });

    it.each([false, true])('says once that it can run any code, though the PC says so too (switch %s)', (on) => {
        held.on = on;
        const card = showCommand({ text: 'print(1)', hidden_lines: 0, unsure: true, unsure_reason: 'environment' }, undefined, undefined, 'Can run any code, with your permissions.');
        expect(screen.getAllByRole('note')).toHaveLength(1);
        expect(card).not.toHaveTextContent('Can run any code');
    });

    it.each([
        ["GAIA can't check where this command reads or writes: python3 runs a script file, which GAIA does not read. It can reach files outside the folders this chat may use.", 'perm-card-reach', 0],
        ['Changes files or repository state where it runs.', 'perm-card-risk', 1],
    ])('reads where a command may reach as information above the warning: %s', (note, look, place) => {
        held.on = true;
        showCommand({ text: 'print(1)', hidden_lines: 0, unsure: true, unsure_reason: 'environment' }, undefined, undefined, note);
        const notes = [...screen.getByTestId('perm-notice').children];
        expect(notes).toHaveLength(2);
        expect(notes[place]).toHaveClass(look, { exact: true });
        expect(notes[1 - place]).toHaveAttribute('data-testid', 'perm-script-unchecked');
        expect(notes[1 - place]).toHaveClass('perm-card-risk');
    });

    const REACH = "GAIA can't check where this command reads or writes: python3 runs a script file, which GAIA does not read. It can reach files outside the folders this chat may use, and GAIA can't tell whether it goes online.";
    const REACH_SHOWN = "This command can reach files outside the folders this chat may use, and GAIA can't tell whether it goes online.";

    it.each([
        ['whole', { text: 'print(1)', hidden_lines: 0 }],
        ['whole, where Python may load more', { text: 'print(1)', hidden_lines: 0, unsure: true, unsure_reason: 'environment' }],
    ])('says only where the command may reach beside a script shown %s', (_, script) => {
        held.on = true;
        const card = showCommand(script, undefined, undefined, REACH);
        expect(card).toHaveTextContent(REACH_SHOWN);
        expect(card).not.toHaveTextContent('which GAIA does not read');
    });

    it.each([
        ['cut short', { text: 'print(1)', hidden_lines: 3 }],
        ['that can\'t be read', { unreadable: 'missing' }],
        ['whose file is in doubt', { text: 'print(1)', hidden_lines: 0, unsure: true, unsure_reason: 'file' }],
        ['that is empty', { text: ' ', hidden_lines: 0 }],
        ['with no text', { unsure: true, unsure_reason: 'environment' }],
        ['of another shape', 'print(1)'],
    ])('does not count a script %s as shown', (_, script) => {
        held.on = true;
        expect(showsWholeScript(shownScript('bash_execute', { _script: script }))).toBe(false);
        expect(showCommand(script, undefined, undefined, REACH)).not.toHaveTextContent('This command can reach files');
    });

    it('keeps every warning of a script card together, above the answers', () => {
        const card = showCommand({ text: 'print("a\u202Eb")', hidden_lines: 0 }, undefined, undefined, 'Changes files or repository state where it runs.');
        const notice = screen.getByTestId('perm-notice');
        const notes = screen.getAllByRole('note');
        expect(notes).toHaveLength(2);
        for (const note of notes) expect(notice).toContainElement(note);
        expect(card.querySelector('.perm-card-head')).not.toContainElement(notice);
    });

    it.each([false, true])('says it of a command that names no file, and offers only Deny (switch %s)', (on) => {
        held.on = on;
        showCommand({ unsure: true, unsure_reason: 'environment' }, true);
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(
            "GAIA can't check everything this command would run, so you can't allow it here. You can run it yourself on your PC.",
        );
        expect(screen.queryByRole('button', { name: /Allow|Always/ })).toBeNull();
    });

    it('takes an unsure card with no reason, or one it doesn\'t know, as one whose file is in doubt', () => {
        showCommand({ unsure: true, unsure_reason: 'later' }, true);
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent("GAIA can't be sure which file this command runs, or what Python loads with it");
    });

    it.each([
        ['marked deny only', { text: 'print(1)', hidden_lines: 0, deny_only: true }, "This script can't be allowed from here, so it can only be denied."],
        ['with no count of hidden lines', { text: 'print(1)' }, "This script can't be read"],
        ['sent as plain text', 'print(1)', "This script can't be read"],
        ['sent as null', null, "This script can't be read"],
    ])('offers only Deny on a script %s', (_, script, why) => {
        showCommand(script);
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(why);
        expect(screen.queryByRole('button', { name: /Allow|Always/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    });

    it('is allowed for this run only, even with a lasting answer sent along', () => {
        showCommand({ text: 'print(1)', hidden_lines: 0 }, undefined, 'bash_execute:exact:python3 build_recon.py');
        expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Always/ })).toBeNull();
    });

    it('says it in Arabic when GAIA can\'t tell which file runs', () => {
        useChatStore.setState({ locale: 'ar' });
        showCommand({ unreadable: 'unreadable', unsure: true }, true);
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent('لا يمكنك السماح به هنا');
    });
});

describe('the card for a command the backend offers no lasting answer on', () => {
    it.each([
        ['python3 -m http.server 8000', {}],
        ["python3 -c 'print(1)'", {}],
        ["python3 -c 'print(1)'", { alwaysLabel: 'python3', changesScope: 'changes to files in /work' }],
        ['python3 a.py', { alwaysScope: 'bash_execute:cmd:python3', changesScope: 'changes to files in /work', toolArgs: { command: 'python3 a.py', _script: { text: 'print(1)', hidden_lines: 0 } } }],
    ])('offers Allow once and Deny only: %s %j', (command, more) => {
        useNotificationStore.getState().addNotification({
            id: 'perm-3', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1',
            agentName: 'GAIA', title: 'Allow running a command?', message: '', timestamp: 1,
            read: false, dismissed: false, priority: 'high', tool: 'run_shell_command', confirmId: 'c-3',
            toolArgs: { command }, ...more,
        });
        const { container } = render(<PermissionPrompt sessionId="chat-1" />);
        expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
        expect(container).not.toHaveTextContent(/Always allow|every chat|More choices/i);
    });
});
