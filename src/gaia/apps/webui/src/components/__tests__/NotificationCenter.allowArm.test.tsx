// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** A row's Allow waits until the row has been still, like the approval card's. */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../NotificationCenter';
import { useNotificationStore, PATH_ACCESS_TOOL } from '../../stores/notificationStore';
import { APPROVAL_ARM_MS } from '../../utils/permissionPrompts.core';
import type { GaiaNotification } from '../../types/agent';

const originalRespond = useNotificationStore.getState().respondToPermission;
const respond = vi.fn().mockResolvedValue(undefined);

const request = (id: string, timestamp: number): GaiaNotification => ({
    id, type: 'permission_request', agentId: 's1', sessionId: 's1', agentName: 'GAIA', title: '', message: '',
    timestamp, read: false, dismissed: false, priority: 'high', confirmId: id,
    tool: PATH_ACCESS_TOOL, toolArgs: { path: `/home/you/${id}.md`, kind: 'file' },
});

// A mouse or touch click carries its click count; one from the keyboard or a screen reader carries 0.
const tap = (el: HTMLElement) => fireEvent.click(el, { detail: 1 });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const allow = () => screen.getByRole('button', { name: /^Allow/ });

// Drives the Allow button's top through a stubbed ResizeObserver; returns a mover and what is watched.
function movable() {
    const callbacks: Array<() => void> = [];
    const watched: Element[] = [];
    vi.stubGlobal('ResizeObserver', class {
        constructor(cb: () => void) { callbacks.push(cb); }
        observe(el: Element) { watched.push(el); }
        disconnect() {}
    });
    let top = 100;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const at = this.classList?.contains('notification-action-allow') ? top : 0;
        return { top: at, left: 0, width: 80, height: 28, right: 80, bottom: at + 28, x: 0, y: at, toJSON: () => ({}) };
    });
    return { move: (to: number) => { top = to; act(() => callbacks.forEach((cb) => cb())); }, watched };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    useNotificationStore.setState({ notifications: [request('p-1', 1000)], typeFilter: null, respondToPermission: respond });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

describe("a notification row's Allow", () => {
    it('ignores a mouse click until the row has been still for the arm wait, then allows', () => {
        render(<NotificationCenter onClose={vi.fn()} />);
        tap(allow());
        wait(APPROVAL_ARM_MS - 1);
        tap(allow());
        expect(respond).not.toHaveBeenCalled();
        wait(1);
        tap(allow());
        expect(respond.mock.calls).toEqual([['p-1', 'allow']]);
    });

    it('says to read first on an early tap and keeps the button pressed, like the card, and never allows later', () => {
        render(<NotificationCenter onClose={vi.fn()} />);
        tap(allow());
        expect(allow().className).toContain('is-pressed');
        const caption = screen.getByText('Read it first. The buttons work in a moment.');
        expect(caption.className).toBe('visually-hidden');
        expect(caption.closest('[role="status"]')).not.toBeNull();
        wait(APPROVAL_ARM_MS * 3);
        expect(respond).not.toHaveBeenCalled();
        expect(allow().className).not.toContain('is-pressed');
    });

    it('waits again when a row inserted above moves it', () => {
        const { move, watched } = movable();
        render(<NotificationCenter onClose={vi.fn()} />);
        expect(watched).toContain(document.querySelector('.notification-rows'));
        wait(APPROVAL_ARM_MS * 3);
        act(() => useNotificationStore.getState().addNotification(request('p-2', 2000)));
        move(180);
        const first = () => [...document.querySelectorAll('.notification-item')]
            .find((row) => row.textContent?.includes('p-1.md'))!
            .querySelector('.notification-action-allow') as HTMLElement;
        tap(first());
        expect(respond).not.toHaveBeenCalled();
        wait(APPROVAL_ARM_MS);
        tap(first());
        expect(respond.mock.calls).toEqual([['p-1', 'allow']]);
    });

    it('stays armed when the list changes size without moving it', () => {
        const { move } = movable();
        render(<NotificationCenter onClose={vi.fn()} />);
        wait(APPROVAL_ARM_MS * 3);
        move(100);
        tap(allow());
        expect(respond.mock.calls).toEqual([['p-1', 'allow']]);
    });

    it('denies on a mouse click at once', () => {
        render(<NotificationCenter onClose={vi.fn()} />);
        tap(screen.getByRole('button', { name: 'Deny' }));
        expect(respond.mock.calls).toEqual([['p-1', 'deny']]);
    });

    it('takes a keyboard or screen reader click at once, as the card does', () => {
        render(<NotificationCenter onClose={vi.fn()} />);
        fireEvent.click(allow());
        expect(respond.mock.calls).toEqual([['p-1', 'allow']]);
    });
});
