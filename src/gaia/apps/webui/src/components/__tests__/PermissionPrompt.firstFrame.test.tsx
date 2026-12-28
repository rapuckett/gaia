// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import { APPROVAL_ARM_CAP_MS, APPROVAL_ARM_MS } from '../../utils/permissionPrompts.core';

const frames = vi.hoisted(() => ({ waiting: [] as (() => void)[] }));
vi.mock('../../utils/drawnFrame', () => ({
    onDrawnFrame: (drawn: () => void) => {
        frames.waiting.push(drawn);
        return () => { frames.waiting = frames.waiting.filter((it) => it !== drawn); };
    },
}));

const originalRespond = useNotificationStore.getState().respondToPermission;
const respond = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
    vi.useFakeTimers();
    respond.mockClear();
    frames.waiting = [];
    useNotificationStore.setState({ notifications: [], respondToPermission: respond });
    useNotificationStore.getState().addNotification({
        id: 'perm-1', type: 'permission_request', agentId: 's', sessionId: 's', agentName: 'GAIA',
        title: 'Allow write_file?', message: '', timestamp: 1, read: false, dismissed: false, priority: 'high',
        tool: 'write_file', toolArgs: { file_path: 'notes.txt', content: 'x' },
    });
});
afterEach(() => {
    vi.useRealTimers();
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const allow = () => screen.getByRole('button', { name: 'Allow once' });
const press = () => {
    act(() => {
        const down = new MouseEvent('pointerdown', { bubbles: true });
        Object.defineProperty(down, 'timeStamp', { value: performance.now() });
        allow().dispatchEvent(down);
    });
    fireEvent.click(allow(), { detail: 1 });
};

it.each([
    ['at once', 0],
    ['after the usual wait', APPROVAL_ARM_MS + 100],
    ['after the longest one', APPROVAL_ARM_CAP_MS + APPROVAL_ARM_MS + 100],
])('a press on Allow before the card is drawn, %s, says to read it first, out loud too, and answers nothing', (_when, at) => {
    render(<PermissionPrompt sessionId="s" />);
    const spoken = screen.getByText('Read it first. The buttons work in a moment.', { ignore: '' });
    const line = screen.getByText('Read it first.', { ignore: '' }).closest('p')!;
    wait(at);
    expect(line.className).not.toContain('is-shown');
    press();
    expect(line.className).toContain('is-shown');
    expect(spoken.closest('[aria-live="polite"]')).toBe(line);
    expect(spoken.closest('[aria-hidden="true"]')).toBeNull();
    expect(respond).not.toHaveBeenCalled();

    act(() => frames.waiting.splice(0).forEach((drawn) => drawn()));
    wait(APPROVAL_ARM_MS - 1);
    press();
    expect(respond).not.toHaveBeenCalled();
    wait(1);
    press();
    expect(respond.mock.calls).toEqual([['perm-1', 'allow']]);
});
