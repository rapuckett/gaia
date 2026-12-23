// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../NotificationCenter';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';

const base = (over: Partial<GaiaNotification>): GaiaNotification => ({
    id: 'n-1', type: 'permission_request', agentId: 'gaia', agentName: 'GAIA', title: 'Blocked',
    message: 'Shell commands are blocked here.', timestamp: Date.now(),
    read: false, dismissed: false, priority: 'high', tool: 'bash_execute',
    ...over,
});

beforeEach(() => useNotificationStore.setState({ notifications: [], typeFilter: null }));

describe('a blocked notice', () => {
    const blocked = (reason: string) => base({
        type: 'policy_alert', reason,
    });

    it('drops the Reason line when it repeats the body', () => {
        useNotificationStore.setState({ notifications: [blocked('Shell commands are blocked here.')] });
        const { container } = render(<NotificationCenter onClose={vi.fn()} />);
        expect(container.querySelector('.notification-policy-reason')).toBeNull();
    });

    it('keeps a Reason that adds something', () => {
        useNotificationStore.setState({ notifications: [blocked('Rule shell-1 forbids it.')] });
        const { container } = render(<NotificationCenter onClose={vi.fn()} />);
        expect(container.querySelector('.notification-policy-reason')).not.toBeNull();
    });
});
