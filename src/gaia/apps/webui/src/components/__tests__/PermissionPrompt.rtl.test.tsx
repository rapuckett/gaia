// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// In Arabic the code a prompt asks about still reads left to right, exactly as it runs.

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore, PATH_ACCESS_TOOL } from '../../stores/notificationStore';
import { useChatStore } from '../../stores/chatStore';
import type { GaiaNotification } from '../../types/agent';
import { isolate, stripIsolates } from '../../i18n/registry';
import permCss from '../PermissionPrompt.css?raw';

const CODE = 'p = r"C:\\Users\\you\\notes.txt"\nt = open(p, encoding="utf-8").read()';

function prompt(over: Partial<GaiaNotification>): void {
    useNotificationStore.getState().addNotification({
        id: 'p1', type: 'permission_request', agentId: 's', sessionId: 's', agentName: 'GAIA',
        title: '', message: '', timestamp: 1, read: false, dismissed: false, priority: 'high',
        ...over,
    } as GaiaNotification);
    render(<PermissionPrompt sessionId="s" />);
}

beforeEach(() => {
    useChatStore.setState({ locale: 'ar' });
    document.documentElement.dir = 'rtl';
    useNotificationStore.setState({ notifications: [] });
});
afterEach(() => {
    useChatStore.setState({ locale: 'en' });
    document.documentElement.dir = 'ltr';
    useNotificationStore.setState({ notifications: [] });
});

describe('permission prompt in Arabic', () => {
    it('labels an email in Arabic, its addresses left to right', () => {
        prompt({ tool: 'send_now', toolArgs: { _exact_text: 'From: jane@example.com\nTo: dana@example.com\nSubject: مرحبا\n\nنص' } });
        const header = screen.getByTestId('perm-mail-header');
        expect([...header.querySelectorAll('dt')].map((dt) => stripIsolates(dt.textContent!))).toEqual(
            expect.arrayContaining([expect.stringMatching(/^من/), expect.stringMatching(/^إلى/), expect.stringMatching(/^الموضوع/)]),
        );
        expect(header.textContent).not.toMatch(/From:|To:/);
        expect(header.querySelector('.perm-mail-from bdi')).toHaveAttribute('dir', 'ltr');
    });

    it('keeps the code to run left to right, and the details too', () => {
        prompt({ tool: 'run_python', toolLabel: 'running python', toolArgs: { code: CODE } });
        expect(screen.getByTestId('perm-code')).toHaveAttribute('dir', 'ltr');
        fireEvent.click(screen.getByRole('button', { name: /Show details/ }));
        for (const pre of document.querySelectorAll('pre')) expect(pre, pre.outerHTML).toHaveAttribute('dir', 'ltr');
    });

    it('lines a shell command up on the left, like the details under it', () => {
        prompt({ tool: 'run_shell_command', toolArgs: { command: 'cd /var/folders/56/work; cat notes.txt' } });
        const command = document.querySelector('.perm-card-command');
        expect(command).toHaveAttribute('dir', 'ltr');
        expect(command).toHaveTextContent('cd /var/folders/56/work; cat notes.txt');
        expect(permCss).toMatch(/\.perm-card-command\s*{[^}]*display:\s*block;[^}]*text-align:\s*start/);
    });

    it('draws each right-to-left word of a command in its own isolate, in written order', () => {
        prompt({ tool: 'run_shell_command', toolArgs: { command: 'cp \u05D0 \u05D1 && echo "\u0645\u0644\u0641\u0661"' } });
        const command = screen.getByTestId('perm-command');
        expect(command).toHaveAttribute('dir', 'ltr');
        expect([...command.querySelectorAll('bdi[data-run="rtl"]')].map((el) => [el.getAttribute('dir'), el.textContent]))
            .toEqual([['rtl', '\u05D0'], ['rtl', '\u05D1'], ['rtl', '\u0645\u0644\u0641']]);
        expect(command.textContent).toBe('cp \u05D0 \u05D1 && echo "\u0645\u0644\u0641\u0661"');
    });

    it('asks in Arabic, the tool kept left to right', () => {
        prompt({ tool: 'some_new_tool', toolLabel: 'editing file', toolArgs: { file_path: 'a.txt', old_content: 'a', new_content: 'b' } });
        const title = screen.getByRole('heading');
        expect(title.textContent).toMatch(/^⁧?هل تسمح لـ GAIA باستخدام هذه الأداة/);
        expect(screen.getByTestId('perm-row-tool')).toHaveAttribute('dir', 'ltr');
        expect(screen.getByTestId('perm-row-tool')).toHaveTextContent(/^editing file$/);
        expect(stripIsolates(title.querySelector('.i18n-gloss')!.textContent!)).toBe('(Allow GAIA to use this tool?)');
    });

    it('keeps a shell command, its folder and its always-allow scope left to right', () => {
        prompt({
            tool: 'run_shell_command', toolLabel: 'running a command', alwaysScope: 'git status',
            toolArgs: { command: 'git status --short', working_directory: 'C:\\repo', _risk_note: 'Runs outside the sandbox.' },
        });
        const card = screen.getByRole('alertdialog');
        expect(card.querySelector('.perm-card-exact')).toHaveAttribute('dir', 'ltr');
        const codes = [...card.querySelectorAll('code')];
        expect(codes.map((c) => c.textContent)).toContain('C:\\repo');
        for (const c of codes) expect(c, c.outerHTML).toHaveAttribute('dir', 'ltr');
        // The scope sits in the translated label as its own first-strong isolate, so it keeps its order.
        expect(screen.getByRole('button', { name: /Always allow/ }).textContent).toContain('\u2068git status\u2069');
    });

    it('labels its buttons in Arabic, with the English still there to find them by', () => {
        useNotificationStore.getState().addNotification({
            id: 'earlier', type: 'permission_request', agentId: 's', sessionId: 's', agentName: 'GAIA',
            title: '', message: '', timestamp: 0, read: false, dismissed: false, priority: 'high',
            tool: 'run_shell_command', alwaysScope: 'git status', toolArgs: { command: 'git status' }, response: 'allow',
        } as GaiaNotification);
        prompt({
            tool: 'run_shell_command', toolLabel: 'running a command', alwaysScope: 'git status',
            toolArgs: { command: 'git status' }, timeoutSeconds: 60,
        });
        const arabic = /\p{Script=Arabic}/u;
        for (const [ar, en] of [['السماح مرة واحدة', 'Allow once'], ['رفض', 'Deny'], ['عرض التفاصيل', 'Show details'], ['السماح دائمًا', 'Always allow']]) {
            const button = screen.getByRole('button', { name: new RegExp(en) });
            expect(button).toHaveTextContent(ar);
            expect(button.querySelector('.i18n-gloss')).toHaveTextContent(en);
        }
        expect(screen.getByRole('button', { name: /Always allow/ })).toHaveTextContent('git status');
        expect(document.querySelector('.perm-card-hint')?.textContent).toMatch(arabic);
        expect(document.querySelector('.perm-card-timer')?.getAttribute('title')).toMatch(arabic);
    });

    it('labels a path prompt\'s allow button in Arabic', () => {
        prompt({ tool: PATH_ACCESS_TOOL, title: 'Let GAIA use this folder?', toolArgs: { path: 'C:\\data' } });
        expect(screen.getByRole('button', { name: /Allow for this chat/ })).toHaveTextContent('السماح في هذه المحادثة');
    });

    it('shows long code whole and left to right in Arabic, with no toggle', () => {
        const long = Array.from({ length: 20 }, (_, i) => `print(${i})`).join('\n');
        prompt({ tool: 'run_python', toolLabel: 'running python', toolArgs: { code: long } });
        const block = screen.getByTestId('perm-code');
        expect(block).toHaveAttribute('dir', 'ltr');
        expect(block.textContent).toBe(long);
        expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
    });

    it('keeps a relayed command left to right', () => {
        prompt({ tool: 'run_shell_command', summary: 'dir /b "C:\\data"\nin C:\\data\nLists files.' });
        expect(screen.getByRole('alertdialog').querySelector('.perm-card-exact')).toHaveAttribute('dir', 'ltr');
    });

    it('asks about a path in Arabic, the path kept left to right', () => {
        prompt({ tool: PATH_ACCESS_TOOL, toolArgs: { path: 'C:\\data\\reports', kind: 'folder' } });
        const card = screen.getByRole('alertdialog');
        expect(card.querySelector('.perm-card-detail code')).toHaveAttribute('dir', 'ltr');
        expect(screen.getByRole('heading')).toHaveTextContent('هل تسمح لـ GAIA باستخدام هذا المجلد؟');
        const question = card.querySelector('.perm-card-question')!;
        expect(question).toHaveTextContent('يريد GAIA استخدام المجلد');
        expect(question.querySelector('bdi[dir="ltr"]')).toHaveTextContent(/^C:\\data\\reports$/);
    });

    it('localizes gaiacpp exact shell always-allow scope in Arabic with LTR isolation and no backticks', () => {
        const command = 'python3 -c "print(42)"';
        prompt({
            tool: 'run_shell_command',
            toolLabel: 'running a command',
            alwaysScope: `bash_execute:exact:${command}`,
            alwaysLabel: `Run \`${command}\``,
            toolArgs: { command },
        });
        const always = screen.getByRole('button', { name: /Always allow/ });
        const arabicOnly = always.cloneNode(true) as HTMLElement;
        arabicOnly.querySelectorAll('small').forEach((g) => g.remove());
        expect(stripIsolates(arabicOnly.textContent ?? '').trim()).toBe(
            `السماح دائمًا بتشغيل ${command} في هذه المحادثة`,
        );
        expect(always.textContent).not.toContain('`');
        expect(arabicOnly.textContent).not.toContain('Run');
        const ltr = [...always.querySelectorAll('bdi[dir="ltr"]')].map((el) => el.textContent);
        expect(ltr).toContain(command);
        const gloss = stripIsolates(always.querySelector('.i18n-gloss')?.textContent ?? '');
        expect(gloss).toBe(`(Always allow running ${command} in this chat)`);
        expect(always.getAttribute('title')).not.toContain('`');
        expect(always.getAttribute('title')).not.toMatch(/[\uE000\uE001]/);
    });

    it('localizes gaiacpp cmd shell always-allow scope in Arabic with LTR isolation', () => {
        prompt({
            tool: 'run_shell_command',
            toolLabel: 'running a command',
            alwaysScope: 'bash_execute:cmd:git',
            alwaysLabel: 'Run git commands',
            toolArgs: { command: 'git status' },
        });
        const always = screen.getByRole('button', { name: /Always allow/ });
        const arabicOnly = always.cloneNode(true) as HTMLElement;
        arabicOnly.querySelectorAll('small').forEach((g) => g.remove());
        expect(stripIsolates(arabicOnly.textContent ?? '').trim()).toBe(
            'السماح دائمًا بتشغيل أوامر git في هذه المحادثة',
        );
        expect(arabicOnly.textContent).not.toContain('Run');
        const ltr = [...always.querySelectorAll('bdi[dir="ltr"]')].map((el) => el.textContent);
        expect(ltr).toContain('git');
        const gloss = stripIsolates(always.querySelector('.i18n-gloss')?.textContent ?? '');
        expect(gloss).toBe('(Always allow running git commands in this chat)');
    });

    it.each([
        ['a command', 'run_shell_command', 'bash_execute:cmd:git', 'git'],
        ['a folder', 'write_file', 'changes to files in /Users/ada/אב/גד', '/Users/ada/אב/גד'],
    ])('keeps %s left to right in the hover tooltip of the lasting button', (_, tool, alwaysScope, value) => {
        prompt({ tool, toolArgs: { command: 'git status', file_path: 'a.md', content: 'x' }, alwaysScope });
        expect(screen.getByTestId('perm-always').getAttribute('title')).toContain(isolate(value, 'ltr'));
    });

    it('keeps the folder left to right in the tooltip under "More choices"', () => {
        const scope = 'changes to files in /Users/ada/אב/גד';
        prompt({ tool: 'write_file', toolArgs: { file_path: 'a.md', content: 'x' }, alwaysScope: 'new files in /Users/ada/אב/גד', changesScope: scope });
        fireEvent.click(document.querySelector('.perm-card-more > button')!);
        expect(screen.getByTestId('perm-always-changes')).toHaveAttribute('title', isolate(scope, 'ltr'));
    });
});
