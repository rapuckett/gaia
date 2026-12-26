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

describe('a folder on the lasting button', () => {
    it.each([
        ['short', '/Users/x/אב/גד'],
        ['long', '/Users/ada/Documents/quarterly/אב/גד'],
    ])('holds each right-to-left name in its place, %s', (_, folder) => {
        raise({ ...SAVES, alwaysScope: `new files in ${folder}`, changesScope: `changes to files in ${folder}` });
        fireEvent.click(screen.getByRole('button', { name: 'More choices' }));
        for (const id of ['perm-always', 'perm-always-changes', 'perm-files-covers']) {
            const held = [...screen.getByTestId(id).querySelectorAll('bdi[data-run="rtl"]')].map((el) => el.textContent);
            expect(held.slice(0, 2), id).toEqual(['אב', 'גד']);
        }
    });

    it('holds them on a command too', () => {
        raise({ toolArgs: { command: 'cat אב/גד' }, alwaysScope: 'bash_execute:exact:cat אב/גד' });
        expect([...screen.getByTestId('perm-always').querySelectorAll('bdi[data-run="rtl"]')].map((el) => el.textContent).slice(0, 2)).toEqual(['אב', 'גד']);
    });
});

describe('"Keep for every chat"', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

    it.each([
        ['en', 'in this chat', 'in every chat'],
        ['es-419', 'en este chat', 'en todos los chats'],
        ['pt-BR', 'nesta conversa', 'em todas as conversas'],
    ] as const)('rewords the button in the room of the longer wording, and waits again before an answer (%s)', (locale, chat, every) => {
        act(() => useChatStore.setState({ locale }));
        raise();
        wait(2000);
        const always = screen.getByTestId('perm-always');
        const words = () => [...always.querySelectorAll('.perm-steady > span')].map((el) => [el.getAttribute('aria-hidden'), el.textContent]);
        expect(words()).toEqual([[null, expect.stringContaining(chat)], ['true', expect.stringContaining(every)]]);
        fireEvent.click(screen.getByTestId('perm-everywhere'), { detail: 1 });
        expect(words()).toEqual([[null, expect.stringContaining(every)], ['true', expect.stringContaining(chat)]]);
        fireEvent.click(always, { detail: 2 });
        expect(respond).not.toHaveBeenCalled();
        wait(1000);
        fireEvent.click(always, { detail: 1 });
        expect(respond).toHaveBeenCalledWith('perm-1', 'always_everywhere');
    });

    it('waits again under "More choices" too', () => {
        raise(SAVES);
        fireEvent.click(screen.getByRole('button', { name: 'More choices' }));
        wait(2000);
        fireEvent.click(screen.getByTestId('perm-everywhere'), { detail: 1 });
        fireEvent.click(screen.getByTestId('perm-always-changes'), { detail: 2 });
        expect(respond).not.toHaveBeenCalled();
    });
});

describe('a collapsed preview', () => {
    const text = Array.from({ length: 400 }, (_, i) => `row ${i}`).join('\n');
    it.each([
        ['a file', { tool: 'write_file', toolArgs: { file_path: '/tmp/a.md', content: text } }, 'perm-write-preview', '380'],
        ['an edit', { tool: 'edit_file', toolArgs: { file_path: '/tmp/a.md', old_content: text, new_content: 'one' } }, 'perm-edit-diff', '381'],
    ])('says how many lines it leaves out until it is opened, %s', (_, over, box, rest) => {
        raise(over);
        expect(screen.getByTestId(box)).toHaveAttribute('data-rest', rest);
        fireEvent.click(screen.getByRole('button', { name: /^Show all/ }));
        expect(screen.getByTestId(box)).not.toHaveAttribute('data-rest');
    });
});
