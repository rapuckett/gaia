// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';

import type { DefaultPermissionMode, PermissionMode } from '@/api/client.types';
import { NEW_CHAT, useComposerQueueStore } from '@/features/composer/composerQueue';
import { DEFAULT_SWITCHES, stricterMode, useNewChatSwitches } from '@/features/composer/newChatChoices';
import { forgetNewChatLine } from '@/features/composer/newChatLine';
import { useConnectionStore } from '@/state/connection';
import { enterFor, exitFor } from '@/ui/motion/spec';

import { MODE_SEEN_MS, usePageSwitches } from './usePageSwitches';

let mockStartMode: DefaultPermissionMode = 'ask';
jest.mock('./useStartMode', () => ({ useStartMode: () => mockStartMode }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const connect = (id: string) => useConnectionStore.getState().setConnection({ baseUrl: `https://${id}.local:4243`, pcId: id });
const line = (...texts: string[]) => useComposerQueueStore.setState({ byChat: { [NEW_CHAT]: texts.map((text, id) => ({ id, text, state: 'queued' as const })) } });

async function page(setting: DefaultPermissionMode) {
    mockStartMode = setting;
    const hook = await renderHook(() => usePageSwitches(useComposerQueueStore((s) => (s.byChat[NEW_CHAT] ?? []).length > 0), {}));
    const now = () => hook.result.current;
    return {
        now,
        set: async (next: DefaultPermissionMode) => {
            mockStartMode = next;
            await hook.rerender(undefined);
        },
        pick: (mode: PermissionMode) => act(async () => now().change({ mode })),
        /** Sends with what the page was when Send was pressed, as a send that first had to read something does. */
        send: async (press: () => boolean) => {
            let sent = false;
            await act(async () => void (sent = press()));
            return sent && now().begin(false)().mode;
        },
    };
}

describeNative('a send that took a moment after Send was pressed', () => {
    beforeEach(() => connect('pc-a'));
    afterEach(() => {
        useComposerQueueStore.setState({ byChat: {} });
        useNewChatSwitches.setState(DEFAULT_SWITCHES);
        forgetNewChatLine();
        useConnectionStore.setState({ connection: null });
    });

    it.each([
        ['ask', 'full_access'],
        ['auto', 'full_access'],
        ['full_access', 'ask'],
    ] as const)('keeps %s, shown at the press, though the setting is %s by then', async (shown, later) => {
        const { now, set, send } = await page(shown);
        const { press } = now();
        await set(later);
        expect(await send(press)).toBe(shown);
        expect(now().switches.mode).toBe(shown);
    });

    it('takes a mode picked by hand meanwhile', async () => {
        const { now, pick, send } = await page('auto');
        const { press } = now();
        await pick('ask');
        expect(await send(press)).toBe('ask');
    });

    it('goes nowhere once another PC is in use', async () => {
        const { now, send } = await page('auto');
        const { press } = now();
        await act(async () => connect('pc-b'));
        expect(await send(press)).toBe(false);
    });

    it.each([
        ['full_access', false],
        ['ask', 'ask'],
    ] as const)('beside messages that came to wait in %s, from a page that showed Ask, gives %s', async (theirs, sent) => {
        const { now, send } = await page('ask');
        const { press } = now();
        await act(async () => {
            useNewChatSwitches.setState({ mode: theirs });
            line('Other');
        });
        expect(await send(press)).toBe(sent);
    });

    it("does not take the page's own looser mode once the messages it was to join are gone", async () => {
        const { now, pick, send } = await page('ask');
        await pick('full_access');
        await act(async () => line('Other'));
        expect(now().switches.mode).toBe('ask');
        const { press } = now();
        await act(async () => useComposerQueueStore.setState({ byChat: {} }));
        expect(await send(press)).toBe(false);
    });

    it.each([
        ['ask', 'workspace', 'ask'],
        ['workspace', 'auto', 'ask'],
        ['auto', 'full_access', 'auto'],
        ['workspace', 'full_access', 'workspace'],
        ['auto', 'auto', 'auto'],
    ] as const)('between %s and %s takes %s', (a, b, stricter) => {
        expect([stricterMode(a, b), stricterMode(b, a)]).toEqual([stricter, stricter]);
    });

    it('waits longer than the chip takes to change', () => {
        expect(MODE_SEEN_MS).toBeGreaterThan(enterFor('fade', false).duration + exitFor('fade', false).duration);
        expect(MODE_SEEN_MS).toBeGreaterThan(enterFor('fade', true).duration + exitFor('fade', true).duration);
    });

    it('is Ask when a chat is made from a page that was never sent from', async () => {
        const { now } = await page('full_access');
        expect(now().begin(false)().mode).toBe('ask');
    });
});
