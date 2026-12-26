// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// The lasting choice: where it stands, how it names a folder, and what its tick does.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useChatStore } from '../../stores/chatStore';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';

const originalRespond = useNotificationStore.getState().respondToPermission;
const respond = vi.fn();

function raise(over: Partial<GaiaNotification> = {}) {
    useNotificationStore.getState().addNotification({
        id: 'perm-1', confirmId: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1', agentName: 'GAIA', title: '', message: '',
        timestamp: 1, read: false, dismissed: false, priority: 'high', tool: 'run_shell_command', toolArgs: { command: 'gh issue list' }, alwaysScope: 'gh issue list', ...over,
    } as GaiaNotification);
    return render(<PermissionPrompt sessionId="chat-1" />);
}
const FOLDER = '/tmp/tides';
const SAVES: Partial<GaiaNotification> = {
    tool: 'write_files', toolArgs: { folder: FOLDER, files: [{ path: `${FOLDER}/1.md`, content: 'x' }, { path: `${FOLDER}/2.md`, content: 'y' }] },
    alwaysScope: `new files in ${FOLDER}`, changesScope: `changes to files in ${FOLDER}`,
};

beforeEach(() => {
    localStorage.clear();
    respond.mockReset().mockResolvedValue(undefined);
    useNotificationStore.setState({ notifications: [], respondToPermission: respond });
});
afterEach(() => {
    act(() => useChatStore.setState({ locale: 'en' }));
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

describe('one order at every size', () => {
    const matchMedia = window.matchMedia;
    afterEach(() => { window.matchMedia = matchMedia; });

    it.each([
        ['a command, small', {}, true, ['Show details', 'Always allow', 'Allow once', 'Deny']],
        ['a command, large', {}, false, ['Show details', 'Always allow', 'Allow once', 'Deny']],
        ['new files, small', SAVES, true, ['Show details', 'More choices', 'Allow new files in', 'Save 2 files', 'Deny']],
        ['new files, large', SAVES, false, ['Show details', 'More choices', 'Allow new files in', 'Save 2 files', 'Deny']],
    ])('%s', (_, over, small, order) => {
        window.matchMedia = ((query: string) => ({ matches: small && query.includes('max-height: 600px'), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
        raise(over);
        expect(screen.getByRole('alertdialog').hasAttribute('data-compact')).toBe(small);
        const names = [...screen.getByRole('alertdialog').querySelectorAll('button')].map((b) => b.textContent!);
        expect(names.map((name) => order.find((start) => name.startsWith(start))).filter(Boolean)).toEqual(order);
    });
});
