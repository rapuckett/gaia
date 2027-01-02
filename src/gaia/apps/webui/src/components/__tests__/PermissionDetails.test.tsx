// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';
import { Presence } from '../motion/Presence';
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
        ['a press beside them', () => fireEvent.click(screen.getByTestId('perm-details'))],
    ])('close with %s, back on the button, with nothing answered', async (_, close) => {
        open();
        close();
        await waitFor(() => expect(screen.queryByTestId('perm-details')).toBeNull());
        await waitFor(() => expect(opener()).toHaveFocus());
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

describe('an answer right after something over the card closes', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    /** Lets the page's own observers run, then the time. */
    const wait = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
    const allow = () => screen.getByRole('button', { name: 'Allow once' });

    const closings: Array<[string, () => void]> = [
        ['a press beside them', () => fireEvent.click(screen.getByTestId('perm-details'), { detail: 1 })],
        ['the X', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }), { detail: 1 })],
        ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ];
    for (const [name, close] of closings) {
        for (const [how, detail] of [['click', 2], ['key', 0]] as const) {
            it(`waits: the details closed with ${name}, then a ${how} on Allow`, async () => {
                await wait(2000);
                open();
                await wait(500);
                close();
                await wait(0);
                fireEvent.click(allow(), { detail });
                expect(respond).not.toHaveBeenCalled();
                expect(screen.getByRole('alertdialog')).not.toHaveAttribute('data-armed');
                // Once more with the dialog off the page.
                for (let i = 0; i < 40 && screen.queryByTestId('perm-details'); i++) await wait(25);
                expect(screen.queryByTestId('perm-details')).toBeNull();
                fireEvent.click(allow(), { detail });
                expect(respond).not.toHaveBeenCalled();
                await wait(1000);
                fireEvent.click(allow(), { detail });
                expect(respond).toHaveBeenCalledTimes(1);
            });
        }
    }

    it.each([['click', 2], ['key', 0]])('waits after any other dialog too, for a %s', async (_, detail) => {
        await wait(2000);
        const settings = (show: boolean) => <Presence show={show}><div role="dialog" aria-modal="true" data-testid="other" /></Presence>;
        const { rerender } = render(settings(true));
        await wait(500);
        rerender(settings(false));
        await wait(0);
        fireEvent.click(allow(), { detail });
        for (let i = 0; i < 40 && screen.queryByTestId('other'); i++) await wait(25);
        fireEvent.click(allow(), { detail });
        expect(respond).not.toHaveBeenCalled();
        await wait(1000);
        fireEvent.click(allow(), { detail });
        expect(respond).toHaveBeenCalledTimes(1);
    });

    it('never takes a key still held down as a press', async () => {
        await wait(2000);
        act(() => allow().focus());
        expect(fireEvent.keyDown(allow(), { key: 'Enter', repeat: true })).toBe(false);
        expect(fireEvent.keyDown(allow(), { key: 'Enter' })).toBe(true);
    });
});
