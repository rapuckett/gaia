// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';
import { PermissionPrompt } from '../PermissionPrompt';

const originalRespond = useNotificationStore.getState().respondToPermission;
const respond = vi.fn();

beforeEach(() => {
    respond.mockReset().mockResolvedValue(undefined);
    useNotificationStore.setState({ notifications: [], respondToPermission: respond });
    useNotificationStore.getState().addNotification({
        id: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1', agentName: 'GAIA', title: '', message: '',
        timestamp: Date.now(), read: false, dismissed: false, priority: 'high', tool: 'run_shell_command', toolArgs: { command: 'git status', depth: 3 },
    } as GaiaNotification);
    render(<PermissionPrompt sessionId="chat-1" />);
});
afterEach(() => useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond }));

const opener = () => screen.getByRole('button', { name: 'Show details' });
function open() {
    act(() => opener().focus());
    fireEvent.click(opener());
    return screen.getByRole('dialog', { name: 'Details' });
}

describe('the details of a call', () => {
    it('open in a dialog of their own, outside the card', () => {
        const dialog = open();
        expect(dialog).toHaveTextContent('"depth": 3');
        expect(screen.getByRole('alertdialog')).not.toContainElement(dialog);
        expect(dialog).toContainElement(document.activeElement as HTMLElement);
    });

    it.each([
        ['Close', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
        ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ])('close with %s, back on the button, with nothing answered', async (_, close) => {
        open();
        close();
        await waitFor(() => expect(screen.queryByTestId('perm-details')).toBeNull());
        expect(opener()).toHaveFocus();
        expect(respond).not.toHaveBeenCalled();
    });

    it('hold Allow while they are open', () => {
        vi.useFakeTimers();
        try {
            act(() => { vi.advanceTimersByTime(5000); });
            open();
            act(() => { vi.advanceTimersByTime(5000); });
            fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
            expect(respond).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });
});
