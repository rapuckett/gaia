// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** GAIA's own warnings come before text the call or Auto supplies, which can be long. */

import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';

const originalRespond = useNotificationStore.getState().respondToPermission;
beforeEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: vi.fn().mockResolvedValue(undefined) });
});
afterEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

describe('the order of warnings', () => {
    it("puts GAIA's notes above Auto's reason", () => {
        useNotificationStore.getState().addNotification({
            id: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1', agentName: 'GAIA', title: 'Allow?', message: '',
            timestamp: 1, read: false, dismissed: false, priority: 'high', tool: 'write_file', autoReason: 'A long reason from Auto.',
            toolArgs: { file_path: '/tmp/a\u202E.md', content: 'x', _risk_note: "This is outside this chat's folders. Allowing it once covers only what is shown here, and reading it back." },
        });
        const { container } = render(<PermissionPrompt sessionId="chat-1" />);
        const reason = container.querySelector('[data-testid="perm-auto-reason"]')!;
        const notes = [...container.querySelectorAll('.perm-card-risk')];
        expect(notes.length).toBeGreaterThan(1);
        for (const note of notes) expect(note.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});
