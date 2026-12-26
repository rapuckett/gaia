// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Something small over part of the card: an answer waits again once it goes.

import { createRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { Popover } from '../Popover';
import { InToastDock } from '../ToastDock';
import { Presence } from '../motion/Presence';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';

const originalRespond = useNotificationStore.getState().respondToPermission;
const respond = vi.fn();
const matchMedia = window.matchMedia;
const anchor = createRef<HTMLButtonElement>();

/** Where each part is drawn: the menu over the start of the card, the toast over Allow. */
let passing: [number, number, number, number] = [0, 0, 0, 0];
const BOXES: Array<[string, [number, number, number, number]]> = [
    ['.popover', [0, 100, 140, 300]],
    ['.toast', [150, 215, 330, 255]],
    ['.perm-card-actions', [10, 220, 310, 250]],
    ['.perm-card-option', [10, 180, 310, 210]],
    ['.perm-card-head', [10, 10, 310, 170]],
    ['.perm-card', [0, 0, 320, 260]],
];

function Page({ menu = false, toast = false, restored = [], clock = 0, close = () => {} }: { menu?: boolean; toast?: boolean; restored?: string[]; clock?: number; close?: () => void }) {
    return (
        <>
            <PermissionPrompt sessionId="chat-1" />
            <button ref={anchor} type="button">Add</button>
            <Popover open={menu} onClose={close} anchor={anchor} label="Add"><button type="button">Attach</button></Popover>
            <InToastDock><Presence show={toast} className="toast toast-dismissible" appear={false}><span>Saved</span></Presence></InToastDock>
            {restored.map((text) => <InToastDock key={text}><div className="toast app-restore-toast">{text}</div></InToastDock>)}
            <p key={clock} className={`clock-${clock}`}>{clock}</p>
        </>
    );
}

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const allow = () => screen.getByRole('button', { name: 'Allow once' });

beforeEach(() => {
    vi.useFakeTimers();
    respond.mockReset().mockResolvedValue(undefined);
    useNotificationStore.setState({ notifications: [], respondToPermission: respond });
    useNotificationStore.getState().addNotification({
        id: 'perm-1', confirmId: 'perm-1', type: 'permission_request', agentId: 'chat-1', sessionId: 'chat-1', agentName: 'GAIA', title: '', message: '',
        timestamp: 1, read: false, dismissed: false, priority: 'high', tool: 'run_shell_command', toolArgs: { command: 'gh issue list' }, alwaysScope: 'gh issue list',
    } as GaiaNotification);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const [left, top, right, bottom] = this.matches('.app-restore-toast') ? passing : BOXES.find(([part]) => this.matches(part))?.[1] ?? [0, 0, 0, 0];
        return new DOMRect(left, top, right - left, bottom - top);
    });
    document.elementFromPoint = (x, y) => {
        for (const [part, [left, top, right, bottom]] of BOXES) {
            const el = document.querySelector(`${part}:not(.app-restore-toast)`);
            if (el && !el.closest('[inert]') && x >= left && x <= right && y >= top && y <= bottom) return el;
        }
        return document.body;
    };
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.matchMedia = matchMedia;
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

describe('something small over part of the card', () => {
    it('waits again after a menu closes under the press that closed it', async () => {
        let menu = true;
        const page = render(<Page />);
        const show = () => page.rerender(<Page menu={menu} close={() => { menu = false; show(); }} />);
        await wait(2000);
        show();
        await wait(1000);
        expect(allow().closest('.presence')).not.toBeNull();
        fireEvent.mouseDown(allow(), { detail: 1 });
        await wait(0);
        fireEvent.click(allow(), { detail: 1 });
        expect(menu).toBe(false);
        expect(respond).not.toHaveBeenCalled();
        await wait(1000);
        fireEvent.click(allow(), { detail: 1 });
        expect(respond).toHaveBeenCalledTimes(1);
    });

    it('waits again after a toast over Allow leaves, on a phone', async () => {
        window.matchMedia = ((query: string) => ({ matches: query.includes('max-width'), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
        const page = render(<Page />);
        await wait(2000);
        page.rerender(<Page toast />);
        await wait(1000);
        page.rerender(<Page />);
        await wait(0);
        fireEvent.click(allow(), { detail: 1 });
        await wait(300);
        fireEvent.click(allow(), { detail: 1 });
        expect(document.querySelector('.toast')).toBeNull();
        expect(respond).not.toHaveBeenCalled();
        await wait(1000);
        fireEvent.click(allow(), { detail: 1 });
        expect(respond).toHaveBeenCalledTimes(1);
    });

    it('answers Deny and Escape at once, whatever has just gone', async () => {
        for (const deny of [
            () => fireEvent.click(screen.getByRole('button', { name: 'Deny' }), { detail: 0 }),
            () => fireEvent.keyDown(window, { key: 'Escape' }),
        ]) {
            respond.mockClear();
            const page = render(<Page />);
            await wait(2000);
            page.rerender(<Page menu />);
            await wait(500);
            page.rerender(<Page />);
            await wait(0);
            deny();
            expect(respond).toHaveBeenCalledWith('perm-1', 'deny');
            page.unmount();
        }
    });

    it('keeps its answers while something beside the card, or a menu over it, changes all the time', async () => {
        const page = render(<Page />);
        await wait(2000);
        for (let clock = 1; clock <= 20; clock++) {
            page.rerender(<Page clock={clock} />);
            await wait(100);
        }
        expect(screen.getByRole('alertdialog')).toHaveAttribute('data-armed');
        page.rerender(<Page menu />);
        for (let clock = 21; clock <= 40; clock++) {
            page.rerender(<Page menu clock={clock} />);
            await wait(100);
        }
        expect(screen.getByRole('alertdialog')).toHaveAttribute('data-armed');
    });
});

describe('a toast that presses go through', () => {
    const ALLOW: typeof passing = [20, 215, 200, 255];
    const press = () => fireEvent.click(allow(), { detail: 1 });
    const why = () => document.querySelector('[data-testid="perm-covered"]:not(.is-exiting *)')?.textContent ?? '';

    it.each([
        ['Allow', ALLOW],
        ['the command', [60, 80, 260, 120]],
        ['the lasting choice', [60, 185, 260, 205]],
    ] as Array<[string, typeof passing]>)('holds Allow while it is over %s, says why, and starts the wait over once it goes', async (_, at) => {
        passing = at;
        const page = render(<Page />);
        await wait(2000);
        page.rerender(<Page restored={['Restored']} />);
        await wait(1000);
        press();
        fireEvent.click(allow(), { detail: 0 });
        expect(respond).not.toHaveBeenCalled();
        await wait(0);
        expect(why()).toBe("A message is covering this request. Try again once it's gone.");
        page.rerender(<Page />);
        await wait(300);
        press();
        fireEvent.click(allow(), { detail: 0 });
        expect(respond).not.toHaveBeenCalled();
        expect(why()).toBe('');
        await wait(1000);
        press();
        expect(respond).toHaveBeenCalledExactlyOnceWith('perm-1', 'allow');
    });

    it.each([
        ['above the card', [20, -60, 300, -10]],
        ['under it', [20, 262, 300, 300]],
        ['beside it', [330, 20, 600, 250]],
    ] as Array<[string, typeof passing]>)('changes nothing %s', async (_, at) => {
        passing = at;
        const page = render(<Page />);
        await wait(2000);
        page.rerender(<Page restored={['Restored']} />);
        await wait(100);
        page.rerender(<Page />);
        await wait(0);
        press();
        expect(respond).toHaveBeenCalledExactlyOnceWith('perm-1', 'allow');
    });

    it('says to close what can be closed, also while a message is over the card too', async () => {
        passing = ALLOW;
        const page = render(<Page />);
        await wait(2000);
        page.rerender(<Page menu restored={['Restored']} />);
        await wait(700);
        press();
        await wait(0);
        expect(why()).toContain("Close what's covering it first.");
        // The menu closes, and the message is still there.
        page.rerender(<Page restored={['Restored']} />);
        await wait(300);
        expect(why()).toContain('A message is covering this request.');
        page.rerender(<Page toast />);
        await wait(700);
        press();
        await wait(0);
        expect(why()).toContain("Close what's covering it first.");
        expect(respond).not.toHaveBeenCalled();
    });

    it('starts the wait over when it moves away or fades out under a press', async () => {
        for (const go of [
            () => { passing = [20, -60, 300, -10]; },
            () => { document.querySelector<HTMLElement>('.app-restore-toast')!.style.opacity = '0'; },
        ]) {
            respond.mockClear();
            passing = ALLOW;
            const page = render(<Page restored={['Restored']} />);
            await wait(2000);
            go();
            fireEvent.pointerDown(allow(), { detail: 1 });
            press();
            expect(respond).not.toHaveBeenCalled();
            await wait(1000);
            press();
            expect(respond).toHaveBeenCalledTimes(1);
            page.unmount();
        }
    });

    it('starts the wait over as its fade ends, before anything is pressed', async () => {
        passing = ALLOW;
        render(<Page restored={['Restored']} />);
        await wait(2000);
        const toast = document.querySelector<HTMLElement>('.app-restore-toast')!;
        toast.style.opacity = '0';
        act(() => { toast.dispatchEvent(new Event('animationend', { bubbles: true })); });
        expect(screen.getByRole('alertdialog')).not.toHaveAttribute('data-armed');
        await wait(1000);
        press();
        expect(respond).toHaveBeenCalledTimes(1);
    });

    it('holds Allow until the last of several has gone, and then waits once', async () => {
        passing = ALLOW;
        const page = render(<Page />);
        await wait(2000);
        for (const restored of [['One'], ['One', 'Two'], ['Two'], ['Two', 'Three'], ['Three']]) {
            page.rerender(<Page restored={restored} />);
            await wait(700);
            press();
            expect(respond).not.toHaveBeenCalled();
        }
        page.rerender(<Page />);
        await wait(300);
        press();
        expect(respond).not.toHaveBeenCalled();
        await wait(300);
        press();
        expect(respond).toHaveBeenCalledTimes(1);
    });

    it('answers Deny and Escape at once under it', async () => {
        for (const deny of [
            () => fireEvent.click(screen.getByRole('button', { name: 'Deny' }), { detail: 0 }),
            () => fireEvent.keyDown(window, { key: 'Escape' }),
        ]) {
            respond.mockClear();
            passing = ALLOW;
            const page = render(<Page restored={['Restored']} />);
            deny();
            expect(respond).toHaveBeenCalledExactlyOnceWith('perm-1', 'deny');
            page.unmount();
        }
    });
});
