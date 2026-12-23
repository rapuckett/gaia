// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Controls whose refusal or failure used to be only logged or a hover title: each now says so in visible text. */

import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../services/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../services/api')>()), uploadFile: vi.fn() }));
vi.mock('../../services/chatTurnApi', () => ({ confirmTool: vi.fn() }));

import { Composer } from '../Composer';
import { useAttachments } from '../../hooks/useAttachments';
import { NotificationCenter } from '../NotificationCenter';
import { NotificationSettings } from '../settings/NotificationSettings';
import { VoiceErrorCard } from '../voice/VoiceErrorCard';
import { useNotificationStore } from '../../stores/notificationStore';
import { usePickedElementsStore, type ElementChipState } from '../../stores/pickedElementsStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { ApiError } from '../../services/api';
import { confirmTool } from '../../services/chatTurnApi';
import type { GaiaNotification } from '../../types/agent';

afterEach(cleanup);

const chip = (ref: string, uploading = false): ElementChipState => ({
    element: { ref, label: 'button', name: ref, selector: 'button', url: 'http://x.test/', crop: null } as unknown as ElementChipState['element'],
    run: 1, include: { html: true, styles: false, screenshot: false }, cropUrl: null, uploading, error: null,
});

function Harness({ onSubmit = vi.fn(), streaming = false }) {
    const [value, setValue] = useState('hello');
    const attachments = useAttachments();
    return <Composer value={value} onChange={setValue} onSubmit={onSubmit} onStop={vi.fn()} streaming={streaming} queueWhileStreaming attachments={attachments} />;
}

describe('Composer blocked by picked elements', () => {
    beforeEach(() => usePickedElementsStore.setState({ chips: [], dismissed: [] }));
    afterEach(() => usePickedElementsStore.setState({ chips: [], dismissed: [] }));

    it('keeps Send tappable, and a tap says why instead of sending', async () => {
        const onSubmit = vi.fn();
        usePickedElementsStore.setState({ chips: [chip('e1', true)] });
        render(<Harness onSubmit={onSubmit} />);
        const send = screen.getByRole('button', { name: 'Send' });
        expect(send).not.toBeDisabled();
        expect(send).toHaveAttribute('aria-disabled', 'true');
        expect(screen.queryByText(/still uploading/)).toBeNull();
        fireEvent.click(send);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(await screen.findByRole('alert')).toHaveTextContent('A picked element is still uploading. Send once it finishes.');
    });

    it('Enter explains too, and the line clears once the block is gone', async () => {
        usePickedElementsStore.setState({ chips: [chip('e1', true)] });
        render(<Harness />);
        fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
        expect(await screen.findByRole('alert')).toBeVisible();
        act(() => usePickedElementsStore.setState({ chips: [chip('e1', false)] }));
        await waitFor(() => expect(screen.queryByText(/still uploading/)).toBeNull(), { timeout: 1500 });
    });
});

describe('Composer while a file uploads', () => {
    it('a tap on Send says to wait for the upload', async () => {
        const onSubmit = vi.fn();
        const api = await import('../../services/api');
        vi.mocked(api.uploadFile).mockReturnValue(new Promise(() => {}));
        URL.createObjectURL = vi.fn(() => 'blob:x');
        URL.revokeObjectURL = vi.fn();
        render(<Harness onSubmit={onSubmit} />);
        fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } });
        const send = await screen.findByRole('button', { name: 'Send' });
        await waitFor(() => expect(send).toHaveAttribute('aria-disabled', 'true'));
        fireEvent.click(send);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(await screen.findByRole('alert')).toHaveTextContent('Wait for the upload to finish, then send.');
    });
});

describe('Notification panel Approve and Deny', () => {
    const prompt: GaiaNotification = {
        // A folder request: the one kind a row shows whole, so it keeps its Allow.
        id: 'p1', type: 'permission_request', agentId: 'gaia', agentName: 'GAIA', title: 'Let GAIA use this folder?', message: 'GAIA needs your OK.',
        timestamp: Date.now(), read: false, dismissed: false, priority: 'high', tool: 'allow_path_access',
        toolArgs: { path: '/home/you/reports', kind: 'folder' }, sessionId: 's1',
    } as GaiaNotification;

    beforeEach(() => useNotificationStore.setState({ notifications: [{ ...prompt }], typeFilter: null }));

    it('a request that already ended says so, and the item reads as read', async () => {
        vi.mocked(confirmTool).mockRejectedValue(new ApiError('gone', 404, 'gone', null));
        render(<NotificationCenter onClose={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
        expect(await screen.findByText("This request has ended, so your answer wasn't needed.")).toBeVisible();
        expect(useNotificationStore.getState().notifications[0].read).toBe(true);
    });

    it('another failure shows its message, the buttons are busy meanwhile, and Retry works', async () => {
        let fail: (e: Error) => void = () => {};
        vi.mocked(confirmTool).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
        render(<NotificationCenter onClose={vi.fn()} />);
        const approve = screen.getAllByRole('button').find((b) => b.classList.contains('notification-action-allow'))!;
        fireEvent.click(approve);
        expect(approve).toBeDisabled();
        expect(approve).toHaveAttribute('aria-busy', 'true');
        await act(async () => { fail(new Error('The agent stopped listening.')); });
        expect(await screen.findByRole('alert')).toHaveTextContent('The agent stopped listening.');
        expect(approve).toBeEnabled();
    });
});

describe('Settings > Notifications, Allow banners', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('says the browser blocked it when the request ends without a grant', async () => {
        vi.stubGlobal('Notification', Object.assign(function () {}, { permission: 'default', requestPermission: () => Promise.resolve('default') }));
        render(<NotificationSettings />);
        fireEvent.click(screen.getByRole('button', { name: 'Allow banners in this browser' }));
        expect(await screen.findByRole('alert')).toHaveTextContent("Your browser blocked notifications for GAIA. Allow them in the browser's site settings, then try again.");
    });
});

describe('Voice error card, Open microphone settings', () => {
    afterEach(() => { delete (window as unknown as { gaiaAPI?: unknown }).gaiaAPI; });

    it('says so when the system pane would not open', async () => {
        (window as unknown as { gaiaAPI: unknown }).gaiaAPI = { system: { openMicSettings: vi.fn(() => Promise.resolve(false)) } };
        useVoiceStore.setState({ error: { code: 'mic_denied' } } as never);
        render(<VoiceErrorCard />);
        fireEvent.click(screen.getByRole('button', { name: 'Open microphone settings' }));
        expect(await screen.findByText("Couldn't open the microphone settings. Open your system's privacy settings and allow the microphone for GAIA.")).toBeVisible();
    });
});
