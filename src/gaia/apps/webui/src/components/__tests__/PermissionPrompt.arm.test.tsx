// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import { APPROVAL_ARM_CAP_MS, APPROVAL_ARM_MS, APPROVAL_MOVE_PX } from '../../utils/permissionPrompts.core';

const originalRespond = useNotificationStore.getState().respondToPermission;
const respond = vi.fn().mockResolvedValue(undefined);

function raise(id = 'perm-1') {
    useNotificationStore.setState({ notifications: [] });
    useNotificationStore.getState().addNotification({
        id, type: 'permission_request', agentId: 's', sessionId: 's', agentName: 'GAIA',
        title: 'Allow write_file?', message: 'The agent wants to execute: write_file',
        timestamp: 1, read: false, dismissed: false, priority: 'high',
        tool: 'write_file', toolArgs: { file_path: 'notes.txt', content: 'x' }, alwaysScope: 'write_file on notes.txt',
    });
}

const answers = () => [
    screen.getByRole('button', { name: 'Allow once' }),
    screen.getByRole('button', { name: /^Always allow/ }),
    screen.getByRole('button', { name: 'Deny' }),
];
// A mouse or touch click carries its click count; one from the keyboard or a screen reader carries 0.
const tap = (el: HTMLElement) => fireEvent.click(el, { detail: 1 });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    useNotificationStore.setState({ notifications: [], respondToPermission: respond });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

// Drives the buttons' top through a stubbed ResizeObserver; returns a mover.
function movable() {
    let resized: () => void = () => {};
    vi.stubGlobal('ResizeObserver', class {
        constructor(cb: () => void) { resized = cb; }
        observe() {}
        disconnect() {}
    });
    let top = 100;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const at = this.classList?.contains('perm-card-actions') ? top : 0;
        return { top: at, left: 0, width: 200, height: 32, right: 200, bottom: at + 32, x: 0, y: at, toJSON: () => ({}) };
    });
    return (to: number) => { top = to; act(() => resized()); };
}
const armed = () => screen.getByRole('alertdialog').hasAttribute('data-armed');

describe('PermissionPrompt arm wait', () => {
    it('ignores every mouse click until the card has been still for the arm wait, then answers', () => {
        raise();
        render(<PermissionPrompt sessionId="s" />);
        answers().forEach(tap);
        wait(APPROVAL_ARM_MS - 1);
        answers().forEach(tap);
        expect(respond).not.toHaveBeenCalled();
        expect(screen.getByRole('alertdialog').hasAttribute('data-armed')).toBe(false);

        wait(1);
        expect(screen.getByRole('alertdialog').getAttribute('data-armed')).toBe('true');
        tap(screen.getByRole('button', { name: 'Allow once' }));
        expect(respond.mock.calls).toEqual([['perm-1', 'allow']]);
    });

    it('takes a keyboard or screen reader click at once', () => {
        raise();
        render(<PermissionPrompt sessionId="s" />);
        fireEvent.click(screen.getByRole('button', { name: /^Always allow/ }));
        expect(respond.mock.calls).toEqual([['perm-1', 'always']]);
    });

    it('arms a prompt that replaces an armed one afresh', () => {
        raise('perm-1');
        render(<PermissionPrompt sessionId="s" />);
        wait(APPROVAL_ARM_MS);
        act(() => raise('perm-2'));
        answers().forEach(tap);
        expect(respond).not.toHaveBeenCalled();
        wait(APPROVAL_ARM_MS);
        tap(screen.getByRole('button', { name: 'Deny' }));
        expect(respond.mock.calls).toEqual([['perm-2', 'deny']]);
    });

    it('starts the wait again when the card or the column below it moves the buttons', () => {
        let resized: () => void = () => {};
        const watched: Element[] = [];
        vi.stubGlobal('ResizeObserver', class {
            constructor(cb: () => void) { resized = cb; }
            observe(el: Element) { watched.push(el); }
            disconnect() {}
        });
        let top = 100;
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            const at = this.classList?.contains('perm-card-actions') ? top : 0;
            return { top: at, left: 0, width: 200, height: 32, right: 200, bottom: at + 32, x: 0, y: at, toJSON: () => ({}) };
        });
        raise();
        render(
            <div data-testid="column">
                <PermissionPrompt sessionId="s" />
                <textarea aria-label="composer" />
            </div>,
        );
        expect(watched).toEqual([screen.getByRole('alertdialog'), screen.getByTestId('column')]);
        wait(APPROVAL_ARM_MS);
        top = 120;
        act(() => resized());
        tap(screen.getByRole('button', { name: /^Always allow/ }));
        expect(respond).not.toHaveBeenCalled();
        wait(APPROVAL_ARM_MS);
        tap(screen.getByRole('button', { name: /^Always allow/ }));
        expect(respond.mock.calls).toEqual([['perm-1', 'always']]);
    });

    it('stays armed when the card or its column changes size without moving the buttons', () => {
        let resized: () => void = () => {};
        vi.stubGlobal('ResizeObserver', class {
            constructor(cb: () => void) { resized = cb; }
            observe() {}
            disconnect() {}
        });
        raise();
        render(<PermissionPrompt sessionId="s" />);
        wait(APPROVAL_ARM_MS);
        act(() => resized());
        expect(screen.getByRole('alertdialog').getAttribute('data-armed')).toBe('true');
        tap(screen.getByRole('button', { name: 'Deny' }));
        expect(respond.mock.calls).toEqual([['perm-1', 'deny']]);
    });

    it('says to read first on an early tap, keeps the button pressed, and never answers later', () => {
        raise();
        render(<PermissionPrompt sessionId="s" />);
        // The slot is there from the start, hidden, so the early tap changes no height.
        const shown = screen.getByText('Read it first.', { ignore: '' });
        const spoken = screen.getByText('Read it first. The buttons work in a moment.', { ignore: '' });
        const line = shown.closest('p')!;
        expect(line.contains(spoken)).toBe(true);
        // Each is for one reader only: the short line is seen, the full one is heard.
        expect(shown.getAttribute('aria-hidden')).toBe('true');
        expect(shown.className).not.toContain('visually-hidden');
        expect(spoken.className).toBe('visually-hidden');
        expect(line.getAttribute('aria-hidden')).toBe('true');
        expect(line.className).not.toContain('is-shown');
        const allow = screen.getByRole('button', { name: 'Allow once' });
        tap(allow);
        expect(line.className).toContain('is-shown');
        expect(spoken.closest('[aria-live="polite"]')).toBe(line);
        expect(spoken.closest('[aria-hidden="true"]')).toBeNull();
        expect(allow.className).toContain('is-pressed');
        wait(APPROVAL_ARM_MS * 3);
        expect(respond).not.toHaveBeenCalled();
        expect(line.closest('[aria-hidden="true"]')).not.toBeNull();
        expect(allow.className).not.toContain('is-pressed');
    });

    it('still denies on Esc at once', () => {
        raise();
        render(<PermissionPrompt sessionId="s" />);
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(respond.mock.calls).toEqual([['perm-1', 'deny']]);
    });

    it('keeps the wait when the buttons drift by no more than the threshold', () => {
        const move = movable();
        raise();
        render(<PermissionPrompt sessionId="s" />);
        wait(APPROVAL_ARM_MS);
        expect(armed()).toBe(true);
        move(100 + APPROVAL_MOVE_PX - 1);
        expect(armed()).toBe(true);
        move(100 + APPROVAL_MOVE_PX);
        expect(armed()).toBe(true);
        tap(screen.getByRole('button', { name: 'Deny' }));
        expect(respond.mock.calls).toEqual([['perm-1', 'deny']]);
    });

    it('does not restart an early wait for a small move', () => {
        const move = movable();
        raise();
        render(<PermissionPrompt sessionId="s" />);
        wait(APPROVAL_ARM_MS - 100);
        move(103);
        wait(100);
        expect(armed()).toBe(true);
    });

    it('restarts the wait when the buttons move by more than the threshold', () => {
        const move = movable();
        raise();
        render(<PermissionPrompt sessionId="s" />);
        wait(APPROVAL_ARM_MS);
        move(100 + APPROVAL_MOVE_PX + 1);
        expect(armed()).toBe(false);
        tap(screen.getByRole('button', { name: 'Deny' }));
        expect(respond).not.toHaveBeenCalled();
        wait(APPROVAL_ARM_MS - 1);
        expect(armed()).toBe(false);
        wait(1);
        expect(armed()).toBe(true);
    });

    it('arms by the cap after first paint even when the buttons keep moving', () => {
        const move = movable();
        raise();
        render(<PermissionPrompt sessionId="s" />);
        for (let i = 1; i <= 8; i++) {
            wait(APPROVAL_ARM_MS / 2);
            if (i * (APPROVAL_ARM_MS / 2) < APPROVAL_ARM_CAP_MS) {
                move(100 + i * 20);
                expect(armed()).toBe(false);
            }
        }
        wait(0);
        expect(armed()).toBe(true);
    });

    it('never arms before the arm wait since the last qualifying move, short of the cap', () => {
        const move = movable();
        raise();
        render(<PermissionPrompt sessionId="s" />);
        wait(300);
        move(200);
        wait(APPROVAL_ARM_MS - 1);
        expect(armed()).toBe(false);
        wait(1);
        expect(armed()).toBe(true);
    });

    it('lets a move after the card armed restart the full wait', () => {
        const move = movable();
        raise();
        render(<PermissionPrompt sessionId="s" />);
        wait(APPROVAL_ARM_CAP_MS + 500);
        expect(armed()).toBe(true);
        move(300);
        expect(armed()).toBe(false);
        wait(APPROVAL_ARM_MS - 1);
        expect(armed()).toBe(false);
        wait(1);
        expect(armed()).toBe(true);
    });
});
