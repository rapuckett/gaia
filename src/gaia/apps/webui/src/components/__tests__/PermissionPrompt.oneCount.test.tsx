// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// While the card counts what is left, the command box's own count is neither seen nor read out.

import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';

const fit = vi.hoisted(() => ({ left: null as { files: boolean; n: number } | null }));
vi.mock('../../hooks/useCardFit', () => ({
    useCardFit: () => ({ more: true, begun: true, left: fit.left, small: false, short: false, scrolls: false, allowSeen: true, refit: () => true }),
}));

// jsdom lays nothing out, so a box with lines below it is said by hand.
const SIZES = { scrollHeight: 600, clientHeight: 100, offsetTop: 300, offsetHeight: 18 };

beforeEach(() => {
    useNotificationStore.setState({ notifications: [] });
    for (const [name, value] of Object.entries(SIZES)) {
        vi.spyOn(HTMLElement.prototype, name as 'offsetTop', 'get').mockReturnValue(value);
    }
});
afterEach(() => {
    vi.restoreAllMocks();
    useNotificationStore.setState({ notifications: [] });
});

function show() {
    useNotificationStore.getState().addNotification({
        id: 'p1', type: 'permission_request', agentId: 's', sessionId: 's', agentName: 'GAIA',
        title: '', message: '', timestamp: 1, read: false, dismissed: false, priority: 'high',
        tool: 'run_shell_command', toolArgs: { command: 'echo one\necho two' },
    } as GaiaNotification);
    render(<PermissionPrompt sessionId="s" />);
}

describe('one line count at a time', () => {
    it('reads out the card\'s count and not the box\'s', () => {
        fit.left = { files: false, n: 46 };
        show();
        const box = screen.getByTestId('perm-lines-below');
        expect(box).toHaveAttribute('aria-hidden', 'true');
        expect(box).toHaveClass('is-counted');
        expect(screen.getByTestId('perm-more-below')).toHaveTextContent('46 more lines');
    });

    it('leaves the box\'s count where the card only says to scroll', () => {
        fit.left = null;
        show();
        const box = screen.getByTestId('perm-lines-below');
        expect(box).not.toHaveAttribute('aria-hidden');
        expect(box).not.toHaveClass('is-counted');
    });
});
