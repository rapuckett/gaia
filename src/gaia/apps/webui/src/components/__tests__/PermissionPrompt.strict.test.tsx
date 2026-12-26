// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Text that may quote what runs is shown strictly: direction marks as codes, each
// right-to-left word in its own isolate, so it reads in the order it was written.

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionPrompt } from '../PermissionPrompt';
import { useNotificationStore } from '../../stores/notificationStore';
import type { GaiaNotification } from '../../types/agent';
import { unseen, unseenCode, visibleCode, visibleText } from '../../utils/calendarApproval.core';

const originalRespond = useNotificationStore.getState().respondToPermission;

/** `x 10 - 3` with a right-to-left mark before the 10: plain bidi draws it `x 3 - 10`. */
const MARKED = 'x \u200F10 - 3';
const CODED = 'x [U+200F]10 - 3';

function notice(over: Partial<GaiaNotification>): GaiaNotification {
    return {
        id: `p-${Math.random()}`, type: 'permission_request', agentId: 's', sessionId: 's', agentName: 'GAIA',
        title: '', message: '', timestamp: 1, read: false, dismissed: false, priority: 'high', ...over,
    } as GaiaNotification;
}

function show(over: Partial<GaiaNotification>, earlier: GaiaNotification[] = []): HTMLElement {
    useNotificationStore.setState({ notifications: [notice(over), ...earlier] });
    render(<PermissionPrompt sessionId="s" />);
    return document.querySelector('section.perm-card') as HTMLElement;
}

const hiddenNote = () => screen.queryByTestId('perm-hidden-note');
const rtlRuns = (el: Element | null) => [...(el?.querySelectorAll('bdi[data-run="rtl"]') ?? [])].map((run) => run.textContent);

beforeEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: vi.fn().mockResolvedValue(undefined) });
});
afterEach(() => {
    useNotificationStore.setState({ notifications: [], respondToPermission: originalRespond });
});

describe('visibleCode', () => {
    it('shows every direction mark as a code, where prose keeps them', () => {
        expect(visibleCode(MARKED, false)).toBe(CODED);
        expect(visibleCode('a\u200Eb\u061Cc', false)).toBe('a[U+200E]b[U+061C]c');
        expect(unseenCode(MARKED)).toBe(true);
        expect(visibleText(MARKED, false)).toBe(MARKED);
        expect(unseen(MARKED)).toBe(false);
    });

    it('keeps tabs and, on request, line breaks', () => {
        expect(visibleCode('a\tb\nc', true)).toBe('a\tb\nc');
        expect(visibleCode('a\nb', false)).toBe('a[U+000A]b');
        expect(unseenCode('cp \u05D0 \u05D1')).toBe(false);
    });
});

describe('strict routes on the approval card', () => {
    it('a script', () => {
        show({ tool: 'run_python', toolArgs: { code: `y = ${MARKED}` } });
        expect(screen.getByTestId('perm-code').textContent).toContain(CODED);
        expect(hiddenNote()).not.toBeNull();
    });

    it('a search query', () => {
        const card = show({ tool: 'search_web', toolArgs: { query: MARKED } });
        expect(card.textContent).toContain(CODED);
        expect(hiddenNote()).not.toBeNull();
    });

    it("an unknown tool's raw details", () => {
        show({ tool: 'some_new_tool', toolArgs: { path: 'a.txt', note: MARKED } });
        fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
        const details = document.querySelector('.perm-details-dialog pre');
        expect(details?.textContent).toContain(CODED);
        expect(hiddenNote()).not.toBeNull();
    });

    it('the summary, when it is all there is', () => {
        const card = show({ tool: 'mystery_tool', summary: `cp \u05D0 \u05D1 ${MARKED}` });
        const summary = card.querySelector('.perm-card-detail');
        expect(summary?.textContent).toBe(`cp \u05D0 \u05D1 ${CODED}`);
        expect(rtlRuns(summary)).toEqual(['\u05D0', '\u05D1']);
        expect(hiddenNote()).not.toBeNull();
    });

    it("a relayed command's extras", () => {
        const card = show({ tool: 'run_shell_command', summary: `echo hi\nin /tmp\n(cp \u05D0 \u05D1 ${MARKED})\nCan run any code, with your permissions.` });
        const extras = [...card.querySelectorAll('.perm-card-detail')].find((p) => p.textContent?.includes('[U+200F]'));
        expect(extras?.textContent).toBe(`(cp \u05D0 \u05D1 ${CODED})`);
        expect(rtlRuns(extras ?? null)).toEqual(['\u05D0', '\u05D1']);
        expect(hiddenNote()).not.toBeNull();
    });

    it('the question to run a command again', () => {
        show({ tool: 'run_shell_command', toolArgs: { command: 'ls' }, rerunQuestion: `Run \`cp \u05D0 \u05D1\` and ${MARKED} again?` });
        const asked = screen.getByTestId('perm-rerun-question');
        expect(asked.textContent).toContain(CODED);
        expect(rtlRuns(asked)).toEqual(['\u05D0', '\u05D1']);
        expect(hiddenNote()).not.toBeNull();
    });

    it('a risk note', () => {
        const card = show({ tool: 'run_shell_command', toolArgs: { command: 'ls', _risk_note: `Copies with cp \u05D0 \u05D1 and ${MARKED}.` } });
        const note = [...card.querySelectorAll('.perm-card-risk')].find((p) => p.textContent?.includes('Copies'));
        expect(note?.textContent).toContain(CODED);
        expect(rtlRuns(note ?? null)).toEqual(['\u05D0', '\u05D1']);
        expect(hiddenNote()).not.toBeNull();
    });

    it("an automation's prompt, which GAIA later acts on alone", () => {
        const card = show({ tool: 'create_automation', toolArgs: { name: 'Daily', every: '1d', prompt: `Compute ${MARKED}` } });
        expect(screen.getByTestId('perm-automation').textContent).toContain(`Compute ${CODED}`);
        expect(card.textContent).not.toContain(MARKED);
        expect(hiddenNote()).not.toBeNull();
    });

    it('the hint under Always allow', () => {
        const scope = 'Python in \u05D0 \u05D1';
        const live = { tool: 'run_python', toolArgs: { code: 'print(1)' }, alwaysScope: scope, risk: 'execute' } as Partial<GaiaNotification>;
        show(live, [notice({ ...live, response: 'allow' })]);
        const hint = document.querySelector('.perm-card-hint');
        expect(hint).toHaveTextContent(scope);
        expect(rtlRuns(hint)).toEqual(['\u05D0', '\u05D1']);
    });
});
