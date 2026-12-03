// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { KeyboardUpOverride } from '../header/useKeyboardUp';
import { MIN_BODY_HEIGHT, PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const ANSWERS = ['perm-allow', 'perm-always', 'perm-deny'];
const WARNINGS = ['perm-code-risk', 'perm-hidden-note', 'perm-risk-note'];

const script = (lines: number) => [...Array.from({ length: lines - 1 }, (_, i) => `print("cleanup step ${i + 1}")`), 'print("pay\u200bpal.com login")'].join('\n');
const SCRIPT = script(12);
const DIFF = {
    file_path: '/Users/Shared/demo/edit-me.txt',
    old_content: Array.from({ length: 30 }, (_, i) => `alpha ${i + 1}`).join('\n'),
    new_content: Array.from({ length: 30 }, (_, i) => `beta ${i + 1}`).join('\n'),
    _risk_note: 'Writes to a file another app has open.',
};

const prompt = (fields: Partial<GaiaNotification>): GaiaNotification => ({
    id: 'p1',
    type: 'permission_request',
    agentId: 'gaia',
    agentName: 'GAIA',
    title: '',
    message: '',
    timestamp: 0,
    read: false,
    dismissed: false,
    priority: 'high',
    timeoutSeconds: 600,
    ...fields,
});
const LONG_SCRIPT = prompt({ tool: 'run_python', alwaysScope: 'run_python', toolArgs: { code: SCRIPT } });
const SHORT_SCRIPT = prompt({ tool: 'run_python', alwaysScope: 'run_python', toolArgs: { code: 'print(1)' } });
const LONGER_SCRIPT = prompt({ tool: 'run_python', alwaysScope: 'run_python', toolArgs: { code: script(30) } });
const LONG_DIFF = prompt({ tool: 'edit_file', toolLabel: 'editing file', alwaysScope: 'edit_file on edit-me.txt', toolArgs: DIFF });

function mount(p: GaiaNotification, { maxHeight, keyboard = false, onAnswer = jest.fn() }: { maxHeight?: number; keyboard?: boolean; onAnswer?: jest.Mock } = {}) {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <KeyboardUpOverride.Provider value={keyboard}>
                    <SheetHost>{children}</SheetHost>
                </KeyboardUpOverride.Provider>
            </ThemeProvider>
        </SafeAreaProvider>
    );
    return render(<PermissionPrompt prompt={p} maxHeight={maxHeight} keepClear={56} onAnswer={onAnswer} />, { wrapper });
}

const layout = (id: string, width: number, height: number) =>
    fireEvent(screen.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width, height } } });

/** The card's fixed parts as they measure at 390 pt: a one-line heading and the warnings, three buttons and the timer. */
async function measureFixed(answersHeight = 260) {
    await layout('perm-head', 342, 24);
    await layout('perm-answers', 342, answersHeight);
}

function within(node: ReturnType<typeof screen.getByTestId>, ancestor: string): boolean {
    for (let up = node.parent; up; up = up.parent) if (up.props.testID === ancestor) return true;
    return false;
}

/**
 * The approval invariant: when any answer renders, every warning that applies renders too, and all of them sit in the
 * card, never inside what scrolls or in the details sheet.
 */
function expectAnswersPinned(applies: string[]) {
    // A sheet over the card hides it from screen readers, not from view.
    const all = { includeHiddenElements: true };
    const shown = ANSWERS.filter((id) => screen.queryByTestId(id, all));
    expect(shown).toEqual(expect.arrayContaining(['perm-allow', 'perm-deny']));
    for (const id of applies) expect(screen.queryByTestId(id, all)).not.toBeNull();
    for (const id of [...shown, ...WARNINGS]) {
        for (const node of screen.queryAllByTestId(id, all)) {
            expect(within(node, 'perm-card')).toBe(true);
            expect(within(node, 'perm-details-scroll')).toBe(false);
            expect(within(node, 'perm-details-sheet')).toBe(false);
        }
    }
}

let saved: ReturnType<typeof Dimensions.get>;
beforeAll(() => {
    saved = Dimensions.get('window');
    Dimensions.set({ window: { ...saved, width: 390, height: 844, fontScale: 1 } });
});
afterAll(() => Dimensions.set({ window: saved }));

describeNative('an approval card in the chat footer', () => {
    it('keeps Allow, Deny and the hidden-character note out of the scrolling details of a 12-line script, inside the card', async () => {
        await mount(LONG_SCRIPT, { maxHeight: 560 });
        await measureFixed();
        expect(screen.getByTestId('perm-details-body')).toBeTruthy();
        for (const id of ['perm-allow', 'perm-deny', 'perm-hidden-note']) {
            const node = screen.getByTestId(id);
            expect(within(node, 'perm-details-scroll')).toBe(false);
            expect(within(node, 'perm-card')).toBe(true);
        }
        expect(within(screen.getByTestId('perm-details-body'), 'perm-details-scroll')).toBe(true);
    });

    it.each([
        ['a long script', LONG_SCRIPT, ['perm-code-risk', 'perm-hidden-note'], false],
        ['a long diff', LONG_DIFF, ['perm-risk-note'], false],
        ['a short script', SHORT_SCRIPT, ['perm-code-risk'], false],
        ['a long script, keyboard up', LONG_SCRIPT, ['perm-code-risk', 'perm-hidden-note'], true],
    ] as const)('holds the answers-and-warnings invariant for %s', async (_, p, applies, keyboard) => {
        await mount(p, { maxHeight: 560, keyboard });
        await measureFixed();
        expectAnswersPinned([...applies]);
        if (keyboard) expect(screen.queryByTestId('perm-details-body')).toBeNull();
    });

    it('gives the details what is left of the cap, less the waiting row, and fades toward what is hidden', async () => {
        await mount(LONG_DIFF, { maxHeight: 560 });
        await measureFixed();
        // 560 less the card's padding, border and gaps (58), the heading and the answers, less the 56 left clear.
        const box = screen.getByTestId('perm-details-scroll');
        expect(box.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ maxHeight: 560 - 58 - 24 - 260 - 56 })]));
        const scroller = screen.getByTestId('perm-details-scroll-scroll');
        await fireEvent(scroller, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 342, height: 162 } } });
        await fireEvent(scroller, 'contentSizeChange', 342, 900);
        expect(screen.getByTestId('perm-details-scroll-fade')).toBeTruthy();
    });

    it('moves the details to a sheet when the cap leaves them under three lines, and keeps the answers and warnings in the card', async () => {
        await mount(LONGER_SCRIPT, { maxHeight: 58 + 24 + 260 + MIN_BODY_HEIGHT - 1 });
        await measureFixed();
        expect(screen.queryByTestId('perm-details-scroll')).toBeNull();
        expectAnswersPinned(['perm-code-risk', 'perm-hidden-note']);
        await fireEvent.press(screen.getByTestId('perm-show-details'));
        await screen.findByTestId('perm-details-sheet');
        // The whole script, every line, with no Show all.
        const text = JSON.stringify(screen.toJSON());
        for (let i = 1; i <= 29; i++) expect(text).toContain(`cleanup step ${i}\\"`);
        expect(text).toContain('pay[U+200B]pal.com login');
        expect(screen.queryByText(/Show all/)).toBeNull();
        expectAnswersPinned(['perm-code-risk', 'perm-hidden-note']);
        expect(screen.getByTestId('perm-details-sheet-close')).toBeTruthy();
        // The sheet repeats the card's warnings above the code, the hidden-character note among them.
        const sheetWarnings = screen.getByTestId('perm-sheet-warnings', { includeHiddenElements: true });
        for (const id of ['perm-code-risk', 'perm-hidden-note']) {
            const inSheet = screen.getByTestId(`${id}-sheet`, { includeHiddenElements: true });
            const inCard = screen.getByTestId(id, { includeHiddenElements: true });
            expect(within(inSheet, 'perm-details-sheet')).toBe(true);
            expect(JSON.stringify(inSheet.props.children)).toEqual(JSON.stringify(inCard.props.children));
        }
        expect(sheetWarnings).toBeTruthy();
        // Close is the sheet's lone bottom action, full width.
        const close = screen.getByTestId('perm-details-sheet-close');
        expect(JSON.stringify(close.parent?.props.style)).toContain('"alignSelf":"stretch"');
    });

    it('shows Show details as a bordered button with a chevron', async () => {
        await mount(LONGER_SCRIPT, { maxHeight: 58 + 24 + 260 + MIN_BODY_HEIGHT - 1 });
        await measureFixed();
        const show = screen.getByTestId('perm-show-details');
        expect(show.props.accessibilityRole).toBe('button');
        expect(show.props.accessibilityLabel).toBe('Show details');
    });

    it('makes the buttons compact when even the Show details row would not fit, keeping every answer and warning', async () => {
        await mount(LONG_SCRIPT, { maxHeight: 58 + 24 + 260 + 20 });
        await measureFixed();
        await layout('perm-show-details', 342, 48);
        expect(screen.queryByTestId('perm-answers-row') ?? screen.queryByTestId('perm-answers-stack')).not.toBeNull();
        expect(screen.getByTestId('perm-timer')).toBeTruthy();
        expectAnswersPinned(['perm-code-risk', 'perm-hidden-note']);
    });

    it('takes MIN_BODY_HEIGHT from the waiting row before it gives up on the details', async () => {
        await mount(LONG_SCRIPT, { maxHeight: 58 + 24 + 260 + MIN_BODY_HEIGHT + 20 });
        await measureFixed();
        const box = screen.getByTestId('perm-details-scroll');
        expect(box.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ maxHeight: MIN_BODY_HEIGHT })]));
    });
});

describeNative('an approval card above the keyboard', () => {
    const fit = async (each: number) => {
        await layout('perm-answers', 342, 120);
        for (const choice of ['once', 'always', 'deny']) await layout(`perm-fit-${choice}`, each, 28);
    };

    it('puts the three answers in one compact row when their measured widths fit the card, in the desktop order', async () => {
        await mount(LONG_SCRIPT, { maxHeight: 560, keyboard: true });
        await fit(100);
        for (const id of ANSWERS) expect(within(screen.getByTestId(id), 'perm-answers-row')).toBe(true);
        // Regular buttons, not the small caption ones.
        expect(JSON.stringify(screen.toJSON())).not.toContain('"minHeight":28');
        const tree = JSON.stringify(screen.toJSON());
        const at = (id: string) => tree.indexOf(`"testID":"${id}"`);
        expect(at('perm-allow')).toBeLessThan(at('perm-always'));
        expect(at('perm-always')).toBeLessThan(at('perm-deny'));
        expect(screen.queryByTestId('perm-answers-stack')).toBeNull();
        expectAnswersPinned(['perm-code-risk', 'perm-hidden-note']);
    });

    it('stacks them when they do not fit', async () => {
        await mount(LONG_SCRIPT, { maxHeight: 560, keyboard: true });
        await fit(140);
        expect(screen.queryByTestId('perm-answers-row')).toBeNull();
        for (const id of ANSWERS) expect(within(screen.getByTestId(id), 'perm-answers-stack')).toBe(true);
        expectAnswersPinned(['perm-code-risk', 'perm-hidden-note']);
    });

    it('holds taps again after the answers move from a row to a stack', async () => {
        jest.useFakeTimers();
        try {
            const onAnswer = jest.fn();
            await mount(LONG_SCRIPT, { maxHeight: 560, keyboard: true, onAnswer });
            await act(async () => {
                jest.advanceTimersByTime(APPROVAL_ARM_MS);
            });
            await fit(140);
            await fireEvent.press(screen.getByTestId('perm-allow'));
            expect(onAnswer).not.toHaveBeenCalled();
            await act(async () => {
                jest.advanceTimersByTime(APPROVAL_ARM_MS);
            });
            await fireEvent.press(screen.getByTestId('perm-allow'));
            expect(onAnswer.mock.calls).toEqual([['once']]);
        } finally {
            jest.useRealTimers();
        }
    });
});
