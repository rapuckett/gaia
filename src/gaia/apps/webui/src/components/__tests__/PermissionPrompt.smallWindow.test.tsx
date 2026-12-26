// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';

function raise(over: Partial<GaiaNotification> = {}) {
    useNotificationStore.getState().addNotification({
        id: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1',
        agentName: 'GAIA', title: 'Allow run_shell_command?', message: '', timestamp: 1,
        read: false, dismissed: false, priority: 'high', tool: 'run_shell_command',
        toolArgs: { command: 'gh issue list --limit 5' }, alwaysScope: 'gh issue list', confirmId: 'confirm-1', ...over,
    });
    return render(<PermissionPrompt sessionId="chat-1" />);
}

const part = (selector: string) => document.querySelector<HTMLElement>(selector)!;

/** jsdom lays nothing out, so a body taller than its box is said by hand. */
function overflow(el: HTMLElement) {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => 600 });
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 200 });
    act(() => { window.dispatchEvent(new Event('resize')); });
}

beforeEach(() => useNotificationStore.setState({ notifications: [] }));
afterEach(() => {
    vi.restoreAllMocks();
    useNotificationStore.setState({ notifications: [] });
});

describe('PermissionPrompt in a small window', () => {
    it('keeps the lasting choice and its reach together outside the scrolling rows, right above the answers', () => {
        raise();
        expect(screen.getByTestId('perm-everywhere').closest('.perm-card-pair')).toContainElement(screen.getByTestId('perm-always'));
        expect([...part('.perm-card-actions').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Allow once', 'Deny']);
        const option = screen.getByTestId('perm-everywhere').closest<HTMLElement>('.perm-card-option')!;
        expect(option.closest('.perm-card-rest, .perm-card-head')).toBeNull();
        expect(option.nextElementSibling?.querySelector('.perm-card-actions')).not.toBeNull();
    });

    it('pins only Allow and Deny in a small window, with the lasting choice and its reach together in the body', () => {
        const before = window.matchMedia;
        window.matchMedia = ((query: string) => ({ matches: query.includes('max-height: 600px'), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
        try {
            raise();
            const always = screen.getByTestId('perm-always');
            const reach = screen.getByTestId('perm-everywhere');
            const answers = part('.perm-card-actions').querySelectorAll('button');
            expect([...answers].map((b) => b.textContent)).toEqual(['Allow once', 'Deny']);
            expect(always.closest('.perm-card-head .perm-card-pair')).toContainElement(reach);
            // Tab reaches them in the order they are read: the lasting pair, then the answers under the body.
            expect(always.compareDocumentPosition(reach) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(reach.compareDocumentPosition(answers[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        } finally {
            window.matchMedia = before;
        }
    });

    it.each([
        ['a command', {}],
        ['a files card', { tool: 'write_files', toolArgs: { folder: '/tmp/a', files: [{ path: '/tmp/a/1.md', content: 'x' }, { path: '/tmp/a/2.md', content: 'y' }] } }],
        ['a request cut short', { toolArgs: { command: 'rm -rf build\n… [+9,000 more characters not shown]' }, argsTruncated: true }],
    ])('says to scroll on %s whose body is out of view, until its end', (_, over) => {
        raise(over as Partial<GaiaNotification>);
        const head = screen.getByTestId('perm-card-head');
        overflow(head);
        expect(screen.getByTestId('perm-more-below')).toHaveClass('is-shown');
        head.scrollTop = 400;
        fireEvent.scroll(head);
        const left = screen.queryByTestId('perm-more-below');
        expect(!left || !!left.closest('.is-exiting')).toBe(true);
        expect(head).toHaveAttribute('data-more-above');
    });

    it('puts an argument name too long to sit beside its value above it', () => {
        const long = 'maximum_number_of_tide_tables_to_return';
        raise({ tool: 'deploy_site', toolArgs: { [long]: 'all', site: 'harbour' } });
        const [first, second] = screen.getByTestId('perm-other-args').querySelectorAll('dt');
        expect(first).toHaveClass('is-long');
        expect(first.nextElementSibling).toHaveClass('is-long');
        expect(second).not.toHaveClass('is-long');
    });

    it('scrolls what Tab lands on into view, and leaves a clicked one where it is', () => {
        const scrolled = vi.fn();
        raise();
        const deny = screen.getByRole('button', { name: 'Deny' });
        Object.defineProperty(deny, 'scrollIntoView', { configurable: true, value: scrolled });
        const matches = vi.spyOn(deny, 'matches').mockReturnValue(false);
        act(() => deny.focus());
        expect(scrolled).not.toHaveBeenCalled();
        act(() => deny.blur());
        matches.mockReturnValue(true);
        act(() => deny.focus());
        expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
        expect(deny.closest('.perm-card-head')).toBeNull();
    });
});
