// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../NotificationCenter';
import { useNotificationStore, PATH_ACCESS_TOOL } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';
import css from '../NotificationCenter.css?raw';

const base = (over: Partial<GaiaNotification>): GaiaNotification => ({
    id: 'n-1', type: 'permission_request', agentId: 'gaia', agentName: 'GAIA', title: 'Let GAIA use this folder?',
    message: 'GAIA wants to use the folder /data. Allow it for this chat?', timestamp: Date.now(),
    read: false, dismissed: false, priority: 'high', tool: PATH_ACCESS_TOOL, toolArgs: { path: '/data', kind: 'folder' },
    ...over,
});

beforeEach(() => useNotificationStore.setState({ notifications: [], typeFilter: null }));

describe('the panel answers a request as the chat card does', () => {
    it('words a file-access request "Allow for this chat" and "Deny"', () => {
        useNotificationStore.setState({ notifications: [base({})] });
        render(<NotificationCenter onClose={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Allow for this chat' })).toHaveClass('is-primary');
        expect(screen.getByRole('button', { name: 'Deny' })).not.toHaveClass('is-primary');
        expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    });

    it('sends any other request to its chat, with no Allow', () => {
        useNotificationStore.setState({ notifications: [base({ tool: 'run_python', toolArgs: {}, sessionId: 's1' })] });
        render(<NotificationCenter onClose={vi.fn()} onOpenChat={vi.fn()} />);
        expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Open chat' })).not.toHaveClass('is-primary');
    });

    it('draws no green or red tint on the pair', () => {
        expect(css).not.toMatch(/notification-action-allow[^}]*accent-green/);
        expect(css).not.toMatch(/notification-action-deny[^}]*danger/);
    });
});
