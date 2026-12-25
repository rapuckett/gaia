// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** The chat card offers Allow only on a request it shows whole, to a person who can see it. */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import { APPROVAL_ARM_CAP_MS } from '../../utils/permissionPrompts.core';
import type { GaiaNotification } from '../../types/agent';
import css from '../PermissionPrompt.css?raw';

const originalRespond = useNotificationStore.getState().respondToPermission;
const respond = vi.fn().mockResolvedValue(undefined);

const request = (over: Partial<GaiaNotification> = {}): GaiaNotification => ({
    id: 'perm-1', type: 'permission_request', agentId: 's', sessionId: 's', agentName: 'GAIA', title: '', message: '',
    timestamp: 1, read: false, dismissed: false, priority: 'high', confirmId: 'perm-1',
    tool: 'run_shell_command', toolLabel: 'running a command', toolArgs: { command: 'ls -la' }, alwaysScope: 'bash_execute:cmd:ls',
    ...over,
});
const raise = (...ns: GaiaNotification[]) => act(() => { useNotificationStore.setState({ notifications: ns }); });
const card = () => screen.getByRole('alertdialog');

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    useNotificationStore.setState({ notifications: [], respondToPermission: respond });
});
afterEach(() => {
    vi.useRealTimers();
    document.body.querySelectorAll('[data-test-cover]').forEach((el) => el.remove());
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

describe('a request the PC cut short', () => {
    it('offers only Deny, and says why', () => {
        raise(request({ argsTruncated: true }));
        render(<PermissionPrompt sessionId="s" />);
        expect(screen.queryByRole('button', { name: /Allow/ })).toBeNull();
        expect(screen.queryByTestId('perm-always')).toBeNull();
        expect(screen.queryByTestId('perm-everywhere')).toBeNull();
        expect(screen.getByTestId('perm-cut-short')).toHaveTextContent(
            "Part of this request is too long to show, so it can't be allowed. Deny it and ask GAIA to do it in smaller steps.",
        );
        fireEvent.click(screen.getByRole('button', { name: 'Deny' }), { detail: 0 });
        expect(respond).toHaveBeenCalledExactlyOnceWith('perm-1', 'deny');
    });

    it('drops the wider folder answer too', () => {
        raise(request({ tool: 'write_file', toolArgs: { file_path: '/a/b.txt', content: 'x' }, alwaysScope: 'write_file on b.txt', changesScope: 'changes to files in /a', argsTruncated: true }));
        render(<PermissionPrompt sessionId="s" />);
        expect(screen.queryByTestId('perm-always-changes')).toBeNull();
        expect(screen.queryByText('More choices')).toBeNull();
    });
});

describe("the PC's cut note", () => {
    it('is set apart from the command: no line mark, the muted tone', () => {
        raise(request({ argsTruncated: true, toolArgs: { command: 'echo aaaa\n… [+12,000 more characters not shown]' } }));
        render(<PermissionPrompt sessionId="s" />);
        const mark = screen.getByTestId('perm-cut-mark');
        expect(mark).toHaveTextContent('… [+12,000 more characters not shown]');
        expect(mark.closest('.perm-run-line')).toHaveClass('is-cut-mark');
        expect(css).toMatch(/\.perm-run-line\.is-cut-mark::before \{[^}]*content: none/);
        expect(css).toMatch(/\.perm-run-cut \{[^}]*color: var\(--text-muted\)/);
    });

    it('is only the PC\'s on a request it cut: the same text in a whole command is part of it', () => {
        raise(request({ toolArgs: { command: 'echo hi\n… [+3 more characters not shown]' } }));
        render(<PermissionPrompt sessionId="s" />);
        expect(screen.queryByTestId('perm-cut-mark')).toBeNull();
        expect(screen.getByTestId('perm-command').querySelectorAll('.perm-run-line:not(.is-cut-mark)')).toHaveLength(2);
    });

    it('says why in the warning tone, not as an error', () => {
        raise(request({ argsTruncated: true }));
        render(<PermissionPrompt sessionId="s" />);
        expect(screen.getByTestId('perm-cut-short')).toHaveClass('perm-card-cut');
        expect(css).toMatch(/\.perm-card-cut \{[^}]*color: var\(--accent-yellow\)/);
    });
});

describe('what runs is on the card whole', () => {
    it('a 60-line command is never collapsed behind a toggle', () => {
        const command = Array.from({ length: 60 }, (_, i) => `echo line-${i + 1}`).join('\n');
        raise(request({ toolArgs: { command } }));
        render(<PermissionPrompt sessionId="s" />);
        const box = screen.getByTestId('perm-command');
        expect(box.textContent).toBe(command);
        expect(box.querySelectorAll('.perm-run-line')).toHaveLength(60);
        expect(screen.queryByText(/Show all/)).toBeNull();
    });

    it('Python code is never collapsed either', () => {
        const code = Array.from({ length: 40 }, (_, i) => `x${i} = ${i}`).join('\n');
        raise(request({ tool: 'run_python', toolArgs: { code }, alwaysScope: undefined }));
        render(<PermissionPrompt sessionId="s" />);
        expect(screen.getByTestId('perm-code').textContent).toBe(code);
        expect(screen.queryByText(/Show all/)).toBeNull();
    });

    it('an argument that runs but has no field of its own shows in the body', () => {
        raise(request({ tool: 'mcp__runner__exec', toolLabel: undefined, toolArgs: { argv: ['rm', '-rf', '/tmp/x'], cmd: 'make clean' }, alwaysScope: undefined }));
        render(<PermissionPrompt sessionId="s" />);
        expect(screen.getByTestId('perm-run-argv').textContent).toBe('"rm"\n"-rf"\n"/tmp/x"');
        expect(screen.getByTestId('perm-run-cmd')).toHaveTextContent('make clean');
    });

    it('shows each argv element on its own, so where one ends can be seen', () => {
        raise(request({ tool: 'mcp__runner__exec', toolLabel: undefined, toolArgs: { argv: ['rm', '-rf /x'] }, alwaysScope: undefined }));
        const { unmount } = render(<PermissionPrompt sessionId="s" />);
        const joined = screen.getByTestId('perm-run-argv').textContent;
        unmount();
        raise(request({ tool: 'mcp__runner__exec', toolLabel: undefined, toolArgs: { argv: ['rm', '-rf', '/x'] }, alwaysScope: undefined }));
        render(<PermissionPrompt sessionId="s" />);
        expect(joined).toBe('"rm"\n"-rf /x"');
        expect(screen.getByTestId('perm-run-argv').textContent).not.toBe(joined);
    });

    it('wraps long lines inside the box and marks where each real line starts', () => {
        expect(css).toMatch(/\.perm-card-run \{[^}]*white-space: pre-wrap/);
        expect(css).toMatch(/\.perm-card-run \{[^}]*overflow-wrap: anywhere/);
        expect(css).toMatch(/\.perm-card-run \{[^}]*overflow-x: hidden/);
        expect(css).toMatch(/\.perm-card-run \{[^}]*font-variant-ligatures: none/);
        expect(css).toMatch(/\.perm-run-line::before \{[^}]*content: "›" \/ ""/);
        expect(css).toMatch(/\.perm-run-line::before \{[^}]*user-select: none/);
    });
});

describe('a covered card', () => {
    it('refuses Allow from the keyboard while a modal covers it, and says why', () => {
        raise(request());
        render(<PermissionPrompt sessionId="s" />);
        const cover = document.createElement('div');
        cover.setAttribute('aria-modal', 'true');
        cover.setAttribute('data-test-cover', '');
        document.body.appendChild(cover);
        fireEvent.click(screen.getByRole('button', { name: 'Allow once' }), { detail: 0 });
        expect(respond).not.toHaveBeenCalled();
        expect(screen.getByTestId('perm-covered')).toBeTruthy();
        // Deny is always safe.
        fireEvent.click(screen.getByRole('button', { name: 'Deny' }), { detail: 0 });
        expect(respond).toHaveBeenCalledExactlyOnceWith('perm-1', 'deny');
    });

    it('allows once nothing covers it', () => {
        raise(request());
        render(<PermissionPrompt sessionId="s" />);
        fireEvent.click(screen.getByRole('button', { name: 'Allow once' }), { detail: 0 });
        expect(respond).toHaveBeenCalledExactlyOnceWith('perm-1', 'allow');
    });
});

describe('back-to-back requests', () => {
    it("a second card doesn't inherit the first one's focused Allow", () => {
        raise(request());
        render(<PermissionPrompt sessionId="s" />);
        act(() => { vi.advanceTimersByTime(APPROVAL_ARM_CAP_MS); });
        const allow = screen.getByRole('button', { name: 'Allow once' });
        allow.focus();
        // Enter on a focused button clicks it, with no click count.
        const enter = () => {
            const el = document.activeElement as HTMLElement;
            fireEvent.keyDown(el, { key: 'Enter' });
            if (el.tagName === 'BUTTON') fireEvent.click(el, { detail: 0 });
        };
        enter();
        expect(respond).toHaveBeenCalledExactlyOnceWith('perm-1', 'allow');
        raise(request({ id: 'perm-2', confirmId: 'perm-2', toolArgs: { command: 'rm -rf build' } }));
        enter();
        expect(respond).toHaveBeenCalledTimes(1);
        expect(useNotificationStore.getState().notifications[0].response).toBeUndefined();
        expect(card()).toHaveAttribute('aria-labelledby', 'perm-perm-2');
        expect(document.activeElement).toBe(card());
    });
});

describe('who a request sends to is on the card before Allow', () => {
    it("every email recipient shows in the body, with no toggle", () => {
        const preview = 'To: a@x.com, b@y.com\nCc: c@z.com\nBcc: hidden@w.com\nSubject: Hi\n\nBody';
        raise(request({ tool: 'send-email/send_now', toolLabel: 'sending email', toolArgs: { _exact_text: preview }, alwaysScope: undefined }));
        render(<PermissionPrompt sessionId="s" />);
        const header = screen.getByTestId('perm-mail-header');
        for (const who of ['a@x.com, b@y.com', 'c@z.com', 'hidden@w.com']) expect(header.textContent).toContain(who);
        expect(screen.queryByText(/Details/)).toBeNull();
    });

    it("a calendar event lists every invitee it emails, none scrolled out of sight", () => {
        const people = Array.from({ length: 40 }, (_, i) => `person${i}@example.com`);
        raise(request({ tool: 'calendar/create_calendar_event', toolLabel: 'creating an event', toolArgs: { title: 'All hands', start: '2026-12-24T10:00', notify_attendees: people }, alwaysScope: undefined }));
        render(<PermissionPrompt sessionId="s" />);
        const box = card().querySelector('.perm-card-people')!;
        for (const who of people) expect(box.textContent).toContain(who);
        expect(css).not.toMatch(/\.perm-card-people\s*\{[^}]*max-height/);
    });

    it("a connector's recipients show in the body, not only under Details", () => {
        raise(request({ tool: 'mcp__slack__post_message', toolLabel: undefined, toolArgs: { channel: '#everyone', text: 'Hi', cc: ['ops@x.com', 'legal@y.com'] }, alwaysScope: undefined }));
        render(<PermissionPrompt sessionId="s" />);
        const facts = screen.getByTestId('perm-recipients');
        expect(facts.textContent).toContain('#everyone');
        expect(facts.textContent).toContain('ops@x.com, legal@y.com');
        expect(facts.closest('.perm-card-args')).toBeNull();
    });

    it('a recipient written with characters that do not show is flagged', () => {
        raise(request({ tool: 'mcp__mail__send', toolLabel: undefined, toolArgs: { to: 'boss\u200b@x.com', body: 'Hi' }, alwaysScope: undefined }));
        render(<PermissionPrompt sessionId="s" />);
        expect(screen.getByTestId('perm-recipients').textContent).toContain('[U+200B]');
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
    });
});

describe('a card body taller than the card', () => {
    it('says more is below until the person scrolls to its end', () => {
        raise(request({ tool: 'calendar/create_calendar_event', toolLabel: 'creating an event', toolArgs: { title: 'Sync', start: '2026-12-24T10:00', notify_attendees: ['a@x.com', 'b@y.com'] }, alwaysScope: undefined }));
        render(<PermissionPrompt sessionId="s" />);
        const head = screen.getByTestId('perm-card-head');
        let top = 0;
        Object.defineProperty(head, 'scrollHeight', { configurable: true, get: () => 600 });
        Object.defineProperty(head, 'clientHeight', { configurable: true, get: () => 200 });
        Object.defineProperty(head, 'scrollTop', { configurable: true, get: () => top, set: (v) => { top = v; } });
        // It fit at first paint, so it had no slot; overflowing now gives it one.
        expect(screen.queryByTestId('perm-more-below')).toBeNull();
        act(() => { head.dispatchEvent(new Event('scroll')); });
        const caption = screen.getByTestId('perm-more-below');
        expect(caption).toHaveTextContent('Scroll to see what this does.');
        expect(caption).toHaveClass('is-shown');
        expect(caption).not.toHaveAttribute('aria-hidden');
        expect(head).toHaveAttribute('data-more-below');
        top = 400;
        act(() => { head.dispatchEvent(new Event('scroll')); });
        expect(head).not.toHaveAttribute('data-more-below');
        // The same slot stays, faded out, so nothing below it moves.
        expect(screen.getByTestId('perm-more-below')).toBe(caption);
        expect(caption).not.toHaveClass('is-shown');
        expect(caption).toHaveAttribute('aria-hidden', 'true');
    });
});
