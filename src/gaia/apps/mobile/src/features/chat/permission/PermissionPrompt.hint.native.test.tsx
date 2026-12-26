// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Where the approval card says why an answer waits: over Allow, or beside the button in view. */

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { useLocaleStore } from '@/state/locale';
import { prompt } from '@/test-support/approvalPhone';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { FULL_SCREEN_SETTLE_MS, PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));
// Its native command does not exist here.
jest.mock('react-native/Libraries/Components/Pressable/useAndroidRippleForView', () => ({ __esModule: true, default: () => null }));

const HIDDEN = { includeHiddenElements: true };
const LONG = Array.from({ length: 40 }, (_, i) => `echo berth ${i + 1}`).join('\n');
const shell = (command: string) => prompt('run_shell_command', { command }, { timeoutSeconds: 600 });
const answered = jest.fn();
const mount = (p: GaiaNotification, maxHeight = 560) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <PermissionPrompt prompt={p} maxHeight={maxHeight} onAnswer={answered} />
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const still = () => wait(APPROVAL_ARM_MS + 50);
const at = (id: string, y: number, height: number) => fireEvent(screen.getByTestId(id, HIDDEN), 'layout', { nativeEvent: { layout: { x: 0, y, width: 342, height } } });
const holds = (height: number) => fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, height);
const press = (id: string) => fireEvent.press(screen.getByTestId(id, HIDDEN));

/** Every test id in reading order. */
const ids = (): string[] => {
    const found: string[] = [];
    const walk = (node: unknown) => {
        if (Array.isArray(node)) node.forEach(walk);
        else if (node && typeof node === 'object') {
            const { props, children } = node as { props?: { testID?: string }; children?: unknown };
            if (props?.testID) found.push(props.testID);
            walk(children);
        }
    };
    walk(screen.toJSON());
    return found;
};
const readFirst = (inside: string) => within(screen.getByTestId(inside, HIDDEN)).queryByTestId('perm-arming-wait', HIDDEN);
const HINTS = ['perm-arming-wait', 'perm-loading', 'perm-scroll-first', 'perm-scroll-more'];
const hints = () => ids().filter((id) => HINTS.includes(id));
const color = (id: string) => StyleSheet.flatten(screen.getByTestId(id, HIDDEN).props.style).color;

/** A card whose command is `height` points tall. */
const card = async (p: GaiaNotification, height: number) => {
    await mount(p);
    await at('perm-head', 0, 24);
    await at('perm-answers', 0, 200);
    await at('perm-lead-part', 0, height);
    await holds(height);
    await at('perm-preview-scroll', 0, Math.min(height, 200));
};

beforeEach(() => {
    jest.useFakeTimers();
    answered.mockClear();
});
afterEach(async () => {
    await act(async () => useLocaleStore.getState().setLocale('en'));
    jest.useRealTimers();
});

describeNative('the hint on a card in the chat', () => {
    let saved: ReturnType<typeof Dimensions.get>;
    beforeAll(() => {
        saved = Dimensions.get('window');
        Dimensions.set({ window: { ...saved, width: 390, height: 844, fontScale: 1 } });
    });
    afterAll(() => Dimensions.set({ window: saved }));

    it.each(['en', 'ar'] as const)('is over Allow, in one block with it, while the request scrolls (%s)', async (locale) => {
        await act(async () => useLocaleStore.getState().setLocale(locale));
        await card(shell(LONG), 1200);
        await press('perm-allow');
        const block = within(screen.getByTestId('perm-allow-block'));
        expect(block.getByTestId('perm-allow-hint')).toBeTruthy();
        expect(block.getByTestId('perm-allow')).toBeTruthy();
        const order = ids();
        const hint = Math.max(order.indexOf('perm-arming-wait'), order.indexOf('perm-scroll-first'));
        expect(hint).toBeGreaterThan(order.indexOf('perm-allow-hint'));
        expect(hint).toBeLessThan(order.indexOf('perm-allow'));
        expect(screen.queryByTestId('perm-arming-slot')).toBeNull();
    });

    it('keeps its line for as long as the card is open', async () => {
        await card(shell(LONG), 1200);
        const room = () => screen.queryByTestId('perm-allow-hint-spacer', HIDDEN);
        expect(room()).toBeTruthy();
        await still();
        await still();
        expect(room()).toBeTruthy();
        await press('perm-deny');
        expect(answered).toHaveBeenCalledWith('deny');
    });

    it('has no line over Allow on a short card, which answers an early tap in place of its countdown', async () => {
        await card(shell('git status'), 40);
        expect(screen.queryByTestId('perm-allow-hint')).toBeNull();
        expect(screen.getByTestId('perm-timer')).toBeTruthy();
        const before = ids().filter((id) => /-(slot|spacer|allow|deny)$/.test(id));
        await press('perm-allow');
        expect(readFirst('perm-arming-slot')).toHaveTextContent('Read it first.');
        expect(screen.queryByTestId('perm-timer')).toBeNull();
        expect(ids().filter((id) => /-(slot|spacer|allow|deny)$/.test(id))).toEqual(before);
        await still();
        expect(screen.getByTestId('perm-timer')).toBeTruthy();
    });

    it.each([['short', 'git status', 40, 'perm-arming-slot'], ['long', LONG, 1200, 'perm-allow-hint']])('answers an early Deny too, on a %s card', async (_, command, height, where) => {
        await card(shell(command), height);
        await press('perm-deny');
        expect(answered).not.toHaveBeenCalled();
        expect(readFirst(where)).toHaveTextContent('Read it first.');
    });

    it('turns amber on an early tap, announced each time, and is gone as soon as Allow can answer', async () => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        announce.mockClear();
        await card(shell(LONG), 1200);
        await holds(1201);
        await press('perm-deny');
        const amber = color('perm-arming-wait');
        await press('perm-allow');
        await press('perm-allow');
        expect(announce.mock.calls.filter(([said]) => said.startsWith('Read it first'))).toHaveLength(3);
        expect(color('perm-arming-wait')).toBe(amber);
        expect(answered).not.toHaveBeenCalled();
        await wait(APPROVAL_ARM_MS + 5);
        expect(hints()).toEqual([]);
        await press('perm-allow');
        expect(answered.mock.calls).toEqual([['once']]);
        announce.mockRestore();
    });
});

describeNative('the hint on the full-screen page', () => {
    let saved: ReturnType<typeof Dimensions.get>;
    beforeAll(() => {
        saved = Dimensions.get('window');
        Dimensions.set({ window: { ...saved, width: 390, height: 844, fontScale: 1 } });
    });
    afterAll(() => Dimensions.set({ window: saved }));
    const REGION = 400;
    const scrollPage = (y: number) => fireEvent.scroll(screen.getByTestId('perm-modal-scroll', HIDDEN), { nativeEvent: { contentOffset: { x: 0, y } } });
    /** A page 1000 points tall in a window of 400, whose answers start at 800: the hint, then Allow at 828. */
    const open = async (p = shell(LONG)) => {
        await mount(p, 300);
        await at('perm-head', 0, 24);
        await at('perm-answers', 0, 260);
        await holds(900);
        await wait(FULL_SCREEN_SETTLE_MS + 50);
        await at('perm-modal-scroll', 0, REGION);
        await at('perm-page-heading', 0, 40);
        await at('perm-page-notes', 0, 300);
        if (screen.queryByTestId('perm-page-hint', HIDDEN)) await at('perm-page-hint', 8, 16);
        if (screen.queryByTestId('perm-allow', HIDDEN)) await at('perm-page-answer-once', 28, 44);
        await at('perm-page-answers', 800, 80);
        await fireEvent(screen.getByTestId('perm-modal-scroll', HIDDEN), 'contentSizeChange', 390, 1000);
    };
    const inBar = () => ids().slice(ids().indexOf('perm-modal-bar')).filter((id) => HINTS.includes(id));

    it('stays beside Deny while Allow is out of view, and is over Allow once both show', async () => {
        await open();
        await press('perm-deny');
        expect(readFirst('perm-modal-bar')).toBeTruthy();
        expect(hints()).toHaveLength(1);
        await scrollPage(600);
        await press('perm-allow');
        expect(hints()).toHaveLength(1);
        expect(inBar()).toEqual([]);
        const order = ids();
        const hint = order.indexOf(hints()[0]!);
        expect(hint).toBeGreaterThan(order.indexOf('perm-allow-hint'));
        expect(hint).toBeLessThan(order.indexOf('perm-allow'));
    });

    it('is beside Deny when Allow shows without the line over it', async () => {
        await open();
        // Allow starts at 828, its hint at 808.
        await scrollPage(820);
        await press('perm-allow');
        expect(inBar()).toHaveLength(1);
        expect(hints()).toHaveLength(1);
    });

    it('has both lines from the start, so neither button moves as a hint comes and goes', async () => {
        await open();
        const rooms = () => ids().filter((id) => id.endsWith('-spacer'));
        const before = rooms();
        expect(before).toEqual(['perm-allow-hint-spacer', 'perm-arming-slot-spacer']);
        for (const y of [600, 820, 0]) {
            await scrollPage(y);
            await press('perm-allow');
            expect(rooms()).toEqual(before);
        }
    });

    it('has none over the answers of a request that can only be denied', async () => {
        await open({ ...shell(LONG), argsTruncated: true });
        expect(screen.queryByTestId('perm-allow-hint', HIDDEN)).toBeNull();
        expect(screen.getByTestId('perm-arming-slot', HIDDEN)).toBeTruthy();
    });
});
