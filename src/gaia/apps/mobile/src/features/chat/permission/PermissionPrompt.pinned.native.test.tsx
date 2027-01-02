// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, within as queriesWithin } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Dimensions, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { KeyboardUpOverride } from '../header/useKeyboardUp';
import { FULL_SCREEN_SETTLE_MS, MIN_BODY_HEIGHT, PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

type ModalProps = { visible?: boolean; transparent?: boolean; presentationStyle?: string; onRequestClose(): void; onShow?(): void; children?: ReactNode };
const mockModal: { props: ModalProps | null } = { props: null };
jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: (props: ModalProps) => {
        mockModal.props = props;
        return props.children ?? null;
    },
}));

const mockNodeHandle = jest.fn();
jest.mock('react-native/Libraries/ReactNative/RendererProxy', () => ({
    ...jest.requireActual('react-native/Libraries/ReactNative/RendererProxy'),
    findNodeHandle: (node: unknown) => mockNodeHandle(node),
}));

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

function mount(p: GaiaNotification, { maxHeight, keyboard = false, repeats, onAnswer = jest.fn() }: { maxHeight?: number; keyboard?: boolean; repeats?: number; onAnswer?: jest.Mock } = {}) {
    const wrapper = ({ children }: { children: ReactNode }) => (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <KeyboardUpOverride.Provider value={keyboard}>
                    <SheetHost>{children}</SheetHost>
                </KeyboardUpOverride.Provider>
            </ThemeProvider>
        </SafeAreaProvider>
    );
    return render(<PermissionPrompt prompt={p} maxHeight={maxHeight} keepClear={56} repeats={repeats} onAnswer={onAnswer} />, { wrapper });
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
        ['a 3,000-character one-line command', 'x'.repeat(3000)],
        ['a 200-line command', Array.from({ length: 200 }, (_, i) => `echo "step ${i + 1}"`).join('\n')],
    ])('keeps Allow and Deny in the card, and the command in a bounded scroll, for %s', async (_, command) => {
        await mount(prompt({ tool: 'run_shell_command', alwaysScope: `bash_execute:exact:${command}`, toolArgs: { command } }), { maxHeight: 560, repeats: 2 });
        await measureFixed();
        expectAnswersPinned([]);
        const scroll = screen.getByTestId('perm-preview');
        expect(within(screen.getAllByText(new RegExp(command.slice(0, 11)))[0], 'perm-preview')).toBe(true);
        expect(JSON.stringify(scroll.props.style)).toMatch(/"maxHeight":\d+/);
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
        await mount(LONG_DIFF, { maxHeight: 700 });
        await measureFixed();
        await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, 100);
        // 700 less the card's padding, border and gaps (70), the heading, the preview with its border and the answers, less the 56 left clear.
        const box = screen.getByTestId('perm-details-scroll');
        expect(box.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ maxHeight: 700 - 70 - 24 - 102 - 260 - 56 })]));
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

    it('opens full screen when a few lines of the preview and the Show details row would not fit beside the answers', async () => {
        jest.useFakeTimers();
        try {
            await mount(LONG_SCRIPT, { maxHeight: 70 + 24 + 260 + 48 + 20 });
            await measureFixed();
            await fireEvent(screen.getByTestId('perm-preview-scroll'), 'contentSizeChange', 342, 400);
            await act(async () => {
                jest.advanceTimersByTime(FULL_SCREEN_SETTLE_MS);
            });
            expect(within(screen.getByTestId('perm-preview'), 'perm-modal-scroll')).toBe(true);
            expect(screen.queryByTestId('perm-card')).toBeNull();
        } finally {
            jest.useRealTimers();
        }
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

describeNative('an approval at the largest text size', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        atFontScale(AX_FONT_SCALE);
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        mockModal.props = null;
    });

    const modalWindow = () => {
        if (!mockModal.props) throw new Error('the full-screen approval never rendered');
        return mockModal.props;
    };
    const settle = (ms = FULL_SCREEN_SETTLE_MS) =>
        act(async () => {
            jest.advanceTimersByTime(ms);
        });

    /** AX5 on a 390 × 844 phone: the heading at its two-line cap, and the warnings and three answers taller than the footer's room. */
    async function openFullScreen(onAnswer = jest.fn()) {
        await mount(LONG_SCRIPT, { maxHeight: 560, onAnswer });
        await layout('perm-head', 342, 92);
        await layout('perm-answers', 342, 760);
        await settle();
        return screen.getByTestId('perm-modal');
    }

    it('caps the heading at 1.5x and two lines, the answers at 1.5x, and the warnings and code at 2x', async () => {
        await mount(LONG_SCRIPT);
        const heading = screen.getByRole('header');
        expect(heading.props.maxFontSizeMultiplier).toBe(1.5);
        expect(heading.props.numberOfLines).toBe(2);
        expect(screen.getByText('Allow once').props.maxFontSizeMultiplier).toBe(1.5);
        expect(screen.getByTestId('perm-code-risk').props.maxFontSizeMultiplier).toBe(2);
        expect(screen.getByText(/cleanup step 1"/).props.maxFontSizeMultiplier).toBe(2);
    });

    it('opens full screen when the heading, warnings and answers do not fit: Deny and the deadline fixed below, the warnings before Allow', async () => {
        const page = await openFullScreen();
        expect(screen.queryByTestId('perm-card')).toBeNull();
        expect(page.props.accessibilityViewIsModal).toBe(true);
        expect(modalWindow()).toEqual(expect.objectContaining({ visible: true, presentationStyle: 'fullScreen' }));
        expect(modalWindow().transparent).toBeFalsy();
        for (const id of ['perm-deny', 'perm-timer']) {
            expect(within(screen.getByTestId(id), 'perm-modal-bar')).toBe(true);
            expect(within(screen.getByTestId(id), 'perm-modal-scroll')).toBe(false);
        }
        for (const id of ['perm-code-risk', 'perm-hidden-note', 'perm-show-details', 'perm-allow', 'perm-always']) {
            expect(within(screen.getByTestId(id), 'perm-modal-scroll')).toBe(true);
        }
        // The page reads in order, and the heading is whole there.
        const tree = JSON.stringify(screen.toJSON());
        const at = (id: string) => tree.indexOf(`"testID":"${id}"`);
        const heading = screen.getByRole('header');
        expect(heading.props.numberOfLines).toBeUndefined();
        expect(at('perm-show-details')).toBeLessThan(at('perm-code-risk'));
        expect(at('perm-show-details')).toBeLessThan(at('perm-hidden-note'));
        expect(at('perm-code-risk')).toBeLessThan(at('perm-allow'));
        expect(at('perm-hidden-note')).toBeLessThan(at('perm-allow'));
        expect(at('perm-allow')).toBeLessThan(at('perm-always'));
        expect(at('perm-always')).toBeLessThan(at('perm-deny'));
    });

    it('opens nothing when the footer is short only in passing', async () => {
        const card = (maxHeight: number) => <PermissionPrompt prompt={LONG_SCRIPT} maxHeight={maxHeight} keepClear={56} onAnswer={jest.fn()} />;
        const view = await mount(LONG_SCRIPT, { maxHeight: 900 });
        await layout('perm-head', 342, 92);
        await layout('perm-answers', 342, 600);
        await view.rerender(card(300));
        await settle(FULL_SCREEN_SETTLE_MS / 2);
        await view.rerender(card(900));
        await settle(FULL_SCREEN_SETTLE_MS * 2);
        expect(screen.queryByTestId('perm-modal')).toBeNull();
        expectAnswersPinned(['perm-code-risk', 'perm-hidden-note']);
    });

    it('never closes on back or the escape gesture: back takes focus to Deny', async () => {
        const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
        focus.mockClear();
        const onAnswer = jest.fn();
        const page = await openFullScreen(onAnswer);
        await act(async () => {
            modalWindow().onRequestClose();
        });
        expect(screen.getByTestId('perm-modal')).toBeTruthy();
        expect(focus.mock.calls).toEqual([[expect.objectContaining({ props: expect.objectContaining({ testID: 'perm-deny' }) }), 'focus']]);
        await act(async () => {
            page.props.onAccessibilityEscape();
        });
        expect(screen.getByTestId('perm-modal')).toBeTruthy();
        expect(onAnswer).not.toHaveBeenCalled();
    });

    it('starts on its heading, not a button', async () => {
        const focus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => undefined);
        focus.mockClear();
        mockNodeHandle.mockReset().mockReturnValue(77);
        await openFullScreen();
        await act(async () => {
            modalWindow().onShow?.();
        });
        const heading = screen.getByTestId('perm-page-heading');
        expect(heading.props.accessibilityRole).toBe('header');
        expect(focus).toHaveBeenCalledTimes(1);
        expect(mockNodeHandle.mock.calls[0][0].props.testID).toBe('perm-page-heading');
        expect(focus).toHaveBeenCalledWith(77);
    });

    it('back closes an open details sheet first, and the page stays', async () => {
        await openFullScreen();
        await settle(APPROVAL_ARM_MS);
        await fireEvent.press(screen.getByTestId('perm-show-details'));
        await screen.findByTestId('perm-details-sheet');
        await act(async () => {
            modalWindow().onRequestClose();
        });
        await settle(1000);
        expect(screen.queryByTestId('perm-details-sheet')).toBeNull();
        expect(screen.getByTestId('perm-modal')).toBeTruthy();
    });

    it('holds every tap until the page has sat still', async () => {
        const onAnswer = jest.fn();
        await openFullScreen(onAnswer);
        await fireEvent.press(screen.getByTestId('perm-allow'));
        await fireEvent.press(screen.getByTestId('perm-show-details'));
        expect(onAnswer).not.toHaveBeenCalled();
        expect(screen.queryByTestId('perm-details-sheet')).toBeNull();
        await settle(APPROVAL_ARM_MS);
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(onAnswer.mock.calls).toEqual([['deny']]);
    });

    it('is announced once', async () => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        announce.mockClear();
        await openFullScreen();
        await act(async () => {
            modalWindow().onShow?.();
        });
        // VoiceOver reads the page's heading as it takes focus; TalkBack is told.
        expect(announce).toHaveBeenCalledTimes(Platform.OS === 'android' ? 1 : 0);
    });

    it('closes when the deadline passes', async () => {
        await openFullScreen();
        await settle(601_000);
        expect(screen.queryByTestId('perm-modal')).toBeNull();
        expect(screen.getByTestId('perm-expired')).toBeTruthy();
    });
});

describeNative('the details sheet', () => {
    it('ends its body a footer above the bottom, so the last line scrolls clear of Close', async () => {
        await mount(LONGER_SCRIPT, { maxHeight: 58 + 24 + 260 + MIN_BODY_HEIGHT - 1 });
        await measureFixed();
        await fireEvent.press(screen.getByTestId('perm-show-details'));
        await screen.findByTestId('perm-details-sheet');
        await layout('perm-details-sheet-footer', 358, 48);
        const style = screen.getByTestId('perm-details-sheet').props.style;
        expect(style.paddingBottom).toBeGreaterThanOrEqual(48);
    });

    it('caps its title and Close at 1.5x and its code at 2x', async () => {
        await mount(LONGER_SCRIPT, { maxHeight: 58 + 24 + 260 + MIN_BODY_HEIGHT - 1 });
        await measureFixed();
        await fireEvent.press(screen.getByTestId('perm-show-details'));
        await screen.findByTestId('perm-details-sheet');
        const inSheet = queriesWithin(screen.getByTestId('sheet-host-overlay'));
        expect(inSheet.getByRole('header').props.maxFontSizeMultiplier).toBe(1.5);
        expect(screen.getByText('Close').props.maxFontSizeMultiplier).toBe(1.5);
        expect(screen.getAllByText(/cleanup step 1"/)[0].props.maxFontSizeMultiplier).toBe(2);
    });
});
