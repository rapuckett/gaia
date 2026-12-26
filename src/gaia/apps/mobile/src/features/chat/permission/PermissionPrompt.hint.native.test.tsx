// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/** Where the approval card says why an answer waits: over Allow, or beside the button in view. */

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Platform, StyleSheet } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { useLocaleStore } from '@/state/locale';
import { prompt } from '@/test-support/approvalPhone';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { motion } from '@/ui/tokens/generated';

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
        await wait(1500 + motion.duration.standard + 5);
        expect(screen.getByTestId('perm-timer')).toBeTruthy();
    });

    it('cross-fades the countdown and the hint of a short card in one place, both ways', async () => {
        await card(shell('git status'), 40);
        /** The layer that holds `id`: where it lies, and the fade around it. */
        const layer = (id: string) => {
            let node = screen.getByTestId(id, HIDDEN).parent;
            let fades = false;
            while (node && StyleSheet.flatten(node.props.style)?.position !== 'absolute') {
                if (node.props.exiting) fades = true;
                node = node.parent;
            }
            return { place: StyleSheet.flatten(node!.props.style), fades };
        };
        const spacer = () => screen.getByTestId('perm-arming-slot-spacer', HIDDEN).children.length;
        const room = spacer();
        const countdown = layer('perm-timer');
        expect(countdown).toEqual({ place: { position: 'absolute', top: 0, start: 0, end: 0 }, fades: true });
        await press('perm-allow');
        expect(layer('perm-arming-wait')).toEqual(countdown);
        expect(spacer()).toBe(room);
        await wait(1500 + motion.duration.standard + 5);
        expect(layer('perm-timer')).toEqual(countdown);
        expect(screen.queryByTestId('perm-arming-wait', HIDDEN)).toBeNull();
        expect(spacer()).toBe(room);
    });

    it.each(['perm-allow', 'perm-deny'])('is spoken once for each early tap on %s of a short card', async (button) => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        await card(shell('git status'), 40);
        announce.mockClear();
        for (const tap of [1, 2]) {
            await press(button);
            expect(announce.mock.calls).toEqual(Array(tap).fill(['Read it first. The buttons work in a moment.']));
        }
        // The line itself is hidden from a screen reader, and nothing on the card speaks up around it.
        expect(screen.queryByTestId('perm-arming-wait')).toBeNull();
        for (let node = screen.getByTestId('perm-arming-wait', HIDDEN).parent; node && node.props.testID !== 'perm-card'; node = node.parent) {
            expect(node.props.accessibilityLiveRegion ?? 'none').toBe('none');
            expect(node.props.accessibilityRole).not.toBe('alert');
        }
        await still();
        expect(announce).toHaveBeenCalledTimes(2);
        announce.mockRestore();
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
        await wait(1500 + motion.duration.standard + 5);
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
        await at('perm-modal-pinned', 56, 444);
        await at('perm-page-notes', 500, 300);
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

    // Measured at 320x568 with the largest text: Allow ends at the fold, after the box above it lost a few lines.
    it.each([
        { card: 'an email', region: 337, head: 69, box: [946, 858], notes: 61, hint: 30, allow: 57, answers: 1092, content: 1118, scrolled: 766 },
        { card: 'a command', region: 264, head: 78, box: [334, 290], notes: 104, hint: 66, allow: 61, answers: 532, content: 803, scrolled: 363 },
        { card: 'a connector', region: 337, head: 69, box: [476, 476], notes: 61, hint: 30, allow: 57, answers: 622, content: 736, scrolled: 384 },
    ])('is over Allow when both just fit, though the answers moved up: $card', async ({ region, head, box, notes, hint, allow, answers, content, scrolled }) => {
        const usual = Dimensions.get('window');
        Dimensions.set({ window: { ...usual, width: 320, height: 568, fontScale: 3.1 } });
        await open();
        await at('perm-modal-scroll', 0, region);
        await at('perm-page-heading', 0, head);
        await at('perm-page-notes', 0, notes);
        await at('perm-page-hint', 8, hint);
        await at('perm-page-answer-once', hint + 12, allow);
        await at('perm-modal-pinned', 0, box[0]!);
        await at('perm-page-answers', answers, 98);
        await at('perm-modal-pinned', 0, box[1]!);
        await fireEvent(screen.getByTestId('perm-modal-scroll', HIDDEN), 'contentSizeChange', 320, content);
        await scrollPage(scrolled);
        await press('perm-allow');
        expect(hints()).toHaveLength(1);
        expect(inBar()).toEqual([]);
        // Three points further up, the end of Allow is out of view.
        await scrollPage(scrolled - 3);
        await press('perm-allow');
        expect(inBar()).toHaveLength(1);
        Dimensions.set({ window: usual });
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

/** The line's 1.5 seconds, and its fade in on top. */
const HELD = 1500 + motion.duration.standard;

describeNative('how long "Read it first" stays after an early tap', () => {
    let saved: ReturnType<typeof Dimensions.get>;
    beforeAll(() => {
        saved = Dimensions.get('window');
        Dimensions.set({ window: { ...saved, width: 390, height: 844, fontScale: 1 } });
    });
    afterAll(() => Dimensions.set({ window: saved }));
    afterEach(() => jest.restoreAllMocks());

    const line = () => screen.queryByTestId('perm-arming-wait', HIDDEN);
    const short = (more?: Partial<GaiaNotification>) => card({ ...shell('git status'), ...more }, 40);
    const layout = () => ids().filter((id) => /^perm-(allow|deny|always|arming-slot|answers)/.test(id));

    it.each(['perm-allow', 'perm-deny'])('is at least 1.5 seconds from the tap on %s, and sends nothing', async (button) => {
        await short();
        await press(button);
        const where = layout();
        await wait(HELD - 1);
        expect(line()).toHaveTextContent('Read it first.');
        expect(answered).not.toHaveBeenCalled();
        await wait(2);
        expect(line()).toBeNull();
        expect(layout()).toEqual(where);
    });

    it('lets Allow answer as soon as it opens, while the line still shows', async () => {
        await short();
        await press('perm-allow');
        await still();
        expect(line()).not.toBeNull();
        await press('perm-allow');
        expect(answered.mock.calls).toEqual([['once']]);
        expect(line()).toBeNull();
    });

    it('is not started over by another early tap', async () => {
        await short();
        await press('perm-allow');
        await wait(APPROVAL_ARM_MS / 2);
        await press('perm-allow');
        await wait(HELD - APPROVAL_ARM_MS / 2 + 1);
        expect(line()).toBeNull();
        expect(answered).not.toHaveBeenCalled();
    });

    it('gives the countdown back as soon as Allow opens with under 15 seconds left', async () => {
        await short({ timeoutSeconds: 12 });
        await press('perm-allow');
        expect(line()).not.toBeNull();
        await still();
        expect(line()).toBeNull();
        expect(screen.getByTestId('perm-timer', HIDDEN)).toBeTruthy();
    });

    it('gives way to the countdown when the time drops under 15 seconds while it shows', async () => {
        await short({ timeoutSeconds: 15 });
        await press('perm-allow');
        await wait(900);
        expect(line()).not.toBeNull();
        await wait(150);
        expect(line()).toBeNull();
    });

    it('keeps the same time under Reduce Motion', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
        await short();
        await press('perm-allow');
        await wait(HELD - 1);
        expect(line()).not.toBeNull();
        await wait(2);
        expect(line()).toBeNull();
    });

    it.each([['is answered elsewhere', { busy: true }], ['is replaced by another request', { prompt: { ...shell('git log'), id: 'next' } }], ['changes what it asks', { prompt: shell('git push') }]])('goes with the card when it %s', async (_, change) => {
        const before = shell('git status');
        const view = (more: object) => (
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <SheetHost>
                        <PermissionPrompt prompt={before} maxHeight={560} onAnswer={answered} {...more} />
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>
        );
        await render(view({}));
        await press('perm-deny');
        expect(line()).not.toBeNull();
        await screen.rerender(view(change));
        await wait(1);
        expect(line()).toBeNull();
    });

    it('does not turn up once a scroll or a load it was not about is done', async () => {
        await mount(prompt('write_files', { folder: '/Users/Shared', files: [{ path: '/Users/Shared/a.md', content: 'x' }] }, { timeoutSeconds: 600 }));
        await at('perm-lead-part', 30, 200);
        await at('perm-lead-row', 60, 100);
        if (screen.queryByTestId('perm-lead-text')) await at('perm-lead-text', 10, 80);
        await at('perm-preview-scroll', 0, 80);
        await holds(400);
        await press('perm-allow');
        expect(hints()).toEqual(['perm-scroll-first']);
        await at('perm-preview-scroll', 0, 400);
        await still();
        expect(line()).toBeNull();
    });
});
