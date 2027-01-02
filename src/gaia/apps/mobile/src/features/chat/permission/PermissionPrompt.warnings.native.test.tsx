// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { layOut, prompt, USUAL, withApprovalPhone } from '@/test-support/approvalPhone';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { motion } from '@/ui/tokens/generated';

import { FULL_SCREEN_SETTLE_MS, PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const HIDDEN = prompt('run_shell_command', { command: 'echo \u202Ehi' }, { alwaysScope: 'run_shell_command:cmd:echo' });
const NOTED = prompt('run_shell_command', { command: 'echo hi', _risk_note: 'Writes outside the chat.' }, { alwaysScope: 'run_shell_command:cmd:echo' });
/** One long line, with nothing to warn of. */
const PLAIN = prompt('run_shell_command', { command: `echo ${'berth '.repeat(100)}` }, { alwaysScope: 'run_shell_command:cmd:echo' });
const FAILURE ='The PC did not take it.';
const DOWN = 'Scroll down to see it all.';
const UP = 'Scroll up to see it all.';

/** The page's own height, and where its warnings are on it: under a heading of 40, a box of 150 and its details button. */
const REGION = 260;
const WARNINGS = { y: 20, height: 30 };
const WARNINGS_AT = 16 + 40 + 150 + WARNINGS.y;
const CONTENT = 600;
/** The fade at the page's foot, at text twice the usual size. */
const FADE = 48;

const onAnswer = jest.fn();
const allowableRef: { current: (() => string | null) | null } = { current: null };
const spoken = () => allowableRef.current?.() ?? null;
const moved = () => (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo;
const wait = (ms = APPROVAL_ARM_MS + 50) => act(async () => { jest.advanceTimersByTime(ms); });
const settle = async () => {
    for (let i = 0; i < 4; i++) await wait();
};
const at = (id: string, height: number, y = 0) => fireEvent(screen.getAllByTestId(id, { includeHiddenElements: true })[0], 'layout', { nativeEvent: { layout: { x: 0, y, width: 300, height } } });
const scrollPage = (y: number, tall = CONTENT) => fireEvent.scroll(screen.getByTestId('perm-modal-scroll'), { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 300, height: tall }, layoutMeasurement: { width: 300, height: REGION } } });
const press = async (id: string) => {
    onAnswer.mockClear();
    await fireEvent.press(screen.getByTestId(id));
    return onAnswer.mock.calls.length > 0;
};
const hint = () => screen.queryByTestId('perm-scroll-first');
const tone = () => StyleSheet.flatten(hint()!.props.style).color;

const tree = (p: GaiaNotification, more: object = {}) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 620 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
            <SheetHost>
                <PermissionPrompt prompt={p} maxHeight={120} onAnswer={onAnswer} allowableRef={allowableRef} {...more} />
            </SheetHost>
        </ThemeProvider>
    </SafeAreaProvider>
);

async function layOutRequest(warnings: { y: number; height: number }) {
    // First what leaves the box no room to stay in place: it is drawn anew then.
    await at('perm-modal-pinned', 150);
    await at('perm-page-notes', warnings.y + warnings.height);
    await at('perm-page-answer-once', 50);
    await at('perm-page-answer-always', 90);
    await at('perm-page-answer-deny', 50);
    for (const node of screen.queryAllByTestId(/^perm-(lead-|placed$|args-box$|other-args$)/)) await fireEvent(node, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 20 } } });
    await at('perm-preview-row', 20);
    await at('perm-preview-content', 110);
    await at('perm-preview-scroll', 110);
    await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 110);
    if (screen.queryByTestId('perm-page-warnings')) await at('perm-page-warnings', warnings.height, warnings.y);
}

/** Presses Allow until it counts, the page going where each press sends it, on the nearest whole pixel of a 3x screen: every place it went to. */
async function pressThrough(content: number): Promise<number[]> {
    const went = [0];
    for (let i = 0; i < 20; i++) {
        moved().mockClear();
        if (await press('perm-allow')) return went;
        const to = moved().mock.calls.at(-1)?.[0].y;
        if (to !== undefined) {
            went.push(Math.round(to * 3) / 3);
            await scrollPage(went.at(-1)!, content);
            // A second press before the wait is over stays there.
            expect(await press('perm-allow')).toBe(false);
            expect(Math.abs(moved().mock.calls.at(-1)![0].y - went.at(-1)!)).toBeLessThan(1);
        }
        await settle();
    }
    throw new Error(`Allow never counted: ${went.join(', ')}`);
}
const forward = (went: number[]) => went.every((y, i) => i === 0 || y > went[i - 1]);

/** The full-screen page with its box in view and its warnings below the fold. */
async function open(warnings = WARNINGS, content = CONTENT, fontScale = 2, p = HIDDEN, layOutBox?: () => Promise<void>) {
    await act(async () => Dimensions.set({ window: { width: 390, height: 620, fontScale, scale: 3 } }));
    await render(tree(p));
    await at('perm-head', 48);
    await at('perm-answers', 400);
    await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 300, 1200);
    await wait(FULL_SCREEN_SETTLE_MS);
    await at('perm-modal', 620);
    await at('perm-modal-scroll', REGION);
    await at('perm-page-heading', 40);
    await fireEvent(screen.getByTestId('perm-modal-scroll'), 'contentSizeChange', 300, content);
    await layOutRequest(warnings);
    await layOutBox?.();
    expect(screen.queryByTestId('perm-page-warnings') !== null).toBe(p !== PLAIN);
    await settle();
}

/** An answer that fails: its notice grows at the end of the page, which scrolls itself there. */
async function fail() {
    await screen.rerender(tree(HIDDEN, { error: FAILURE }));
    await fireEvent(screen.getByText(FAILURE).parent!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 60 } } });
    await wait(motion.duration.standard + 150);
}

describeNative('the warnings on the full-screen page', () => {
    withApprovalPhone();
    beforeEach(() => {
        onAnswer.mockClear();
        moved().mockClear();
    });

    it('have been in view before Allow, a lasting answer or a spoken yes counts, and stay seen', async () => {
        await open();
        expect(spoken()).toBeNull();
        expect(await press('perm-allow')).toBe(false);
        expect(await press('perm-always')).toBe(false);
        expect(hint()).toHaveTextContent(DOWN);
        // The box still in view, as a spoken yes needs.
        await scrollPage(50);
        await settle();
        expect(spoken()).not.toBeNull();
        expect(hint()?.props.children).not.toBe(DOWN);
        await scrollPage(0);
        await settle();
        expect(spoken()).not.toBeNull();
        expect(await press('perm-always')).toBe(true);
    });

    it('leave Deny free at any time', async () => {
        await open();
        expect(await press('perm-deny')).toBe(true);
    });

    it('count only once they have stood still for the wait', async () => {
        await open();
        await scrollPage(50);
        await wait(APPROVAL_ARM_MS - 100);
        await scrollPage(0);
        await settle();
        expect(spoken()).toBeNull();
    });

    it.each([
        ['the same id brings new content', { ...HIDDEN, toolArgs: { command: 'echo \u202Eho' } }, {}],
        ['the request is made again', HIDDEN, { request: 2 }],
    ])('are waited for again when %s', async (_, p, more) => {
        await open();
        await scrollPage(50);
        await settle();
        expect(spoken()).not.toBeNull();
        await scrollPage(0);
        await screen.rerender(tree(p, more));
        await layOutRequest(WARNINGS);
        await settle();
        await settle();
        expect(spoken()).toBeNull();
        await scrollPage(50);
        await settle();
        await settle();
        expect(spoken()).not.toBeNull();
    });

    it('taller than the page are seen part by part, and the hint points to the part that is left', async () => {
        await open({ y: 20, height: 400 }, 900);
        const shows = REGION - FADE;
        await scrollPage(WARNINGS_AT);
        await settle();
        expect(await press('perm-allow')).toBe(false);
        expect(hint()).toHaveTextContent(DOWN);
        // Past a part of them.
        await scrollPage(640);
        await settle();
        expect(await press('perm-allow')).toBe(false);
        expect(hint()).toHaveTextContent(UP);
        for (const y of [WARNINGS_AT, WARNINGS_AT + shows - 20]) {
            await scrollPage(y);
            await settle();
        }
        expect(await press('perm-allow')).toBe(true);
    });

    it('are waited for again when another one joins them under the same content', async () => {
        await open(WARNINGS, CONTENT, 2, NOTED);
        await scrollPage(50);
        await settle();
        expect(spoken()).not.toBeNull();
        await scrollPage(0);
        await settle();
        expect(spoken()).not.toBeNull();
        await screen.rerender(tree({ ...NOTED, autoReason: 'It \u202Ewrites' }));
        expect(screen.getByTestId('perm-hidden-note')).toBeTruthy();
        await layOutRequest(WARNINGS);
        await settle();
        await settle();
        expect(spoken()).toBeNull();
        expect(hint()).toHaveTextContent(DOWN);
        await scrollPage(50);
        await settle();
        await settle();
        expect(spoken()).not.toBeNull();
    });

    it.each([1.353, 2.143, 3.118])('taller than the page are got through by pressing Allow alone, each press further on (text at %f)', async (fontScale) => {
        await open({ y: 20.2, height: 1500.2 }, 2000, fontScale);
        const went = await pressThrough(2000);
        expect(went.length).toBeGreaterThan(5);
        expect(forward(went)).toBe(true);
    });

    it('ask for no scroll of a screen reader', async () => {
        const reader = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
        try {
            await open();
            expect(await press('perm-allow')).toBe(true);
        } finally {
            reader.mockResolvedValue(false);
        }
    });

    it('are still waited for after the page moved itself past them to a failed answer, until the person has scrolled to them', async () => {
        await open();
        await fail();
        const end = CONTENT - REGION;
        expect(moved().mock.calls.at(-1)).toEqual([{ y: end, animated: false }]);
        await scrollPage(end);
        await settle();
        expect(await press('perm-allow')).toBe(false);
        expect(await press('perm-always')).toBe(false);
        expect(spoken()).toBeNull();
        expect(hint()).toHaveTextContent(UP);
        await scrollPage(WARNINGS_AT - 40);
        await settle();
        expect(await press('perm-allow')).toBe(true);
    });

    it('do not count as seen where only the page itself brought them into view', async () => {
        await open(WARNINGS, 400);
        await fail();
        // They are on the screen now, above the failure.
        await scrollPage(400 - REGION, 400);
        await settle();
        expect(hint()).toHaveTextContent(UP);
        expect(spoken()).toBeNull();
        // The tap asks to see them, and the wait starts there.
        expect(await press('perm-allow')).toBe(false);
        expect(await press('perm-allow')).toBe(false);
        await settle();
        expect(await press('perm-allow')).toBe(true);
    });

    it('are scrolled to by a tap on the dim Allow, which brings the hint out in the warning color', async () => {
        const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        await open();
        const quiet = tone();
        expect(await press('perm-allow')).toBe(false);
        expect(tone()).not.toBe(quiet);
        expect(said).toHaveBeenLastCalledWith(DOWN);
        const to = WARNINGS_AT + WARNINGS.height - REGION + FADE;
        expect(moved().mock.calls).toEqual([[{ y: to, animated: false }]]);
        await scrollPage(to);
        expect(await press('perm-allow')).toBe(false);
        await settle();
        expect(await press('perm-allow')).toBe(true);
    });

    it('are scrolled back to by a tap on the dim Allow after the page moved itself', async () => {
        await open();
        await fail();
        await scrollPage(CONTENT - REGION);
        await settle();
        moved().mockClear();
        expect(await press('perm-allow')).toBe(false);
        const to = moved().mock.calls.at(-1)![0].y;
        expect(to).toBeLessThan(WARNINGS_AT);
        await scrollPage(to);
        await settle();
        expect(await press('perm-allow')).toBe(true);
    });

    it('give the dim Allow and lasting answer the hint for a screen reader, until they count', async () => {
        await open();
        for (const id of ['perm-allow', 'perm-always']) expect(screen.getByTestId(id).props.accessibilityHint).toBe(DOWN);
        expect(screen.getByTestId('perm-deny').props.accessibilityHint).toBeUndefined();
        await scrollPage(50);
        await settle();
        for (const id of ['perm-allow', 'perm-always']) expect(screen.getByTestId(id).props.accessibilityHint).toBeUndefined();
    });
});

describeNative('a tap on the dim Allow of a card', () => {
    withApprovalPhone();
    const lines = (count: number) => Array.from({ length: count }, (_, i) => `echo step ${i + 1}`).join('\n');

    it.each([1.353, 2.143, 3.118])('gets through a last line taller than the page by pressing alone, each press further on (text at %f)', async (fontScale) => {
        // The box shows all of it, so only the page scrolls.
        await open(WARNINGS, 2000, fontScale, PLAIN, async () => {
            const phone = { ...USUAL, columns: 10, line: 20.1, page: true };
            const { content } = await layOut(phone, true);
            expect(content).toBeGreaterThan(1000);
            await at('perm-modal-pinned', content + 26);
            await layOut({ ...phone, view: content }, true);
        });
        const went = await pressThrough(2000);
        expect(went.length).toBeGreaterThan(5);
        expect(forward(went)).toBe(true);
    });

    it.each([1.353, 2.143, 3.118])('gets through a last line taller than its box by pressing alone, each press further on (text at %f)', async (fontScale) => {
        await act(async () => Dimensions.set({ window: { width: 390, height: 844, fontScale, scale: 3 } }));
        onAnswer.mockClear();
        await render(tree(PLAIN, { maxHeight: 560 }));
        await layOut({ ...USUAL, columns: 10, line: 20.1 }, true);
        await settle();
        const went = [0];
        for (let i = 0; i < 20; i++) {
            moved().mockClear();
            if (await press('perm-allow')) break;
            const to = moved().mock.calls.at(-1)?.[0].y;
            if (to !== undefined) {
                went.push(Math.round(to * 3) / 3);
                await fireEvent(screen.getByTestId('perm-preview-scroll'), 'scroll', { nativeEvent: { contentOffset: { x: 0, y: went.at(-1)! } } });
            }
            await settle();
        }
        expect(onAnswer).toHaveBeenCalled();
        expect(went.length).toBeGreaterThan(5);
        expect(forward(went)).toBe(true);
    });

    it('scrolls the box to the last line, which has still to be in view for the wait', async () => {
        onAnswer.mockClear();
        await render(tree(prompt('run_shell_command', { command: lines(20) }), { maxHeight: 560 }));
        const { content } = await layOut(USUAL, true);
        await settle();
        moved().mockClear();
        expect(screen.getByTestId('perm-allow').props.accessibilityHint).toBe(DOWN);
        expect(await press('perm-allow')).toBe(false);
        const { y } = moved().mock.calls.at(-1)![0];
        expect(y).toBeGreaterThan(content - USUAL.view - USUAL.line);
        expect(y).toBeLessThanOrEqual(content - USUAL.view);
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'scroll', { nativeEvent: { contentOffset: { x: 0, y } } });
        expect(await press('perm-allow')).toBe(false);
        await settle();
        expect(await press('perm-allow')).toBe(true);
    });
});
