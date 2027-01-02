// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { GaiaNotification } from '@webui/types/agent';
import { APPROVAL_ARM_MS, SHORT_RUN_LINES } from '@webui/utils/permissionPrompts.core';

import { useLocaleStore } from '@/state/locale';
import { layOut, NARROW_IPAD, prompt, shownWhenAllowed, SMALL_LARGE_TEXT, SMALLEST, USUAL, withApprovalPhone } from '@/test-support/approvalPhone';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { PermissionPrompt } from './PermissionPrompt';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('react-native/Libraries/Modal/Modal', () => ({
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => children ?? null,
}));

const lines = (count: number, last = 'last line') => [...Array.from({ length: count - 1 }, (_, i) => `echo step ${i + 1}`), last].join('\n');
const shell = (command: string) => prompt('run_shell_command', { command });
const script = (text: string) => prompt('execute_python_file', { file_path: '/srv/a.py', _script: { text, hidden_lines: 0 } });

/** Each call with a short text that runs. */
const SHORT: [string, GaiaNotification][] = [
    ['a command', shell(lines(12))],
    ['a command as long as a short one gets', shell(lines(SHORT_RUN_LINES))],
    ['a command that ends in blank lines', shell(`${lines(12)}\n\n  \n`)],
    ['a command with a last line that wraps over more than the box holds', shell(lines(4, `${'word '.repeat(120)}last line`))],
    ['a script', script(lines(12))],
    ['code', prompt('run_python', { code: lines(12) })],
    ['what an automation checks', prompt('create_automation', { name: 'Tidy', every: '1h', check: lines(12) })],
    ['a command handed to a tool GAIA does not know', prompt('frob_widget', { command: lines(12), note: 'hi' })],
    ['a script as long as a short one gets, for a tool GAIA does not know', prompt('frob_widget', { script: lines(SHORT_RUN_LINES) })],
];

describeNative('a short command or script', () => {
    withApprovalPhone();

    describe.each([
        ['on a usual phone', USUAL, 'en'],
        ['at 320 by 568 with large text', SMALL_LARGE_TEXT, 'en'],
        ['at 320 by 568 with the largest text', SMALLEST, 'en'],
        ['at 320 by 568 with the largest text, in Arabic', SMALLEST, 'ar'],
        ['in a narrow window on an iPad', { ...NARROW_IPAD, step: 80 }, 'en'],
    ] as const)('is seen to the end of its last line before Allow, which can always be reached, %s', (_, phone, lang) => {
        beforeEach(() => act(async () => useLocaleStore.getState().setLocale(lang)));
        afterEach(() => act(async () => useLocaleStore.getState().setLocale('en')));
        it.each(SHORT)('%s', async (_name, p) => {
            const { drawn, shown } = await shownWhenAllowed(p, phone);
            expect(shown).not.toBeNull();
            const end = drawn.find(({ text }) => text.includes('last line'))!;
            expect(shown).toBeGreaterThanOrEqual(end.bottom);
        });
    });

    it.each([
        ['blank lines', '\n'.repeat(7)],
        ['lines of many spaces', `\n${' '.repeat(50)}`.repeat(3)],
    ])('is seen to its last line with text in it, not to the %s after that', async (_, after) => {
        const { drawn, shown } = await shownWhenAllowed(shell(`${lines(12)}${after}`), { ...USUAL, line: 36, step: 10 }, undefined, true);
        const count = drawn.find(({ text }) => /\u00d7\d+\]/.test(text))!;
        expect(shown).toBeGreaterThanOrEqual(drawn.find(({ text }) => text.includes('last line'))!.bottom);
        expect(shown).toBeLessThan(count.bottom);
    });

    it.each([
        ['a command', shell(lines(SHORT_RUN_LINES + 1))],
        ['a script', script(lines(SHORT_RUN_LINES + 1))],
        ['a file to save', prompt('write_file', { file_path: '/srv/a.py', content: lines(30) })],
    ])('a longer one, or what nothing runs, is allowed after its first lines: %s', async (_, p) => {
        const { drawn, shown } = await shownWhenAllowed(p, USUAL);
        expect(shown).not.toBeNull();
        expect(shown).toBeLessThan(drawn.find(({ text }) => text.includes('last line'))?.top ?? Infinity);
    });
});

describeNative('while the last line of a short script has not been in view', () => {
    withApprovalPhone();
    const allowableRef: { current: (() => string | null) | null } = { current: null };
    const onAnswer = jest.fn();
    const wait = () => act(async () => { jest.advanceTimersByTime(APPROVAL_ARM_MS + 50); });
    const settle = async () => {
        await wait();
        await wait();
        await wait();
    };
    const to = async (y: number, by = 'scrollBeginDrag') => {
        const box = screen.getByTestId('perm-preview-scroll');
        for (const event of [by, 'scroll', 'scrollEndDrag', 'momentumScrollEnd']) await fireEvent(box, event, { nativeEvent: { contentOffset: { x: 0, y } } });
    };
    const open = async (p = script(lines(20))) => {
        onAnswer.mockClear();
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <ThemeProvider>
                    <SheetHost>
                        <PermissionPrompt prompt={p} maxHeight={560} onAnswer={onAnswer} allowableRef={allowableRef} />
                    </SheetHost>
                </ThemeProvider>
            </SafeAreaProvider>,
        );
        const { content } = await layOut(USUAL, true);
        await settle();
        return content - USUAL.view;
    };
    const tone = () => StyleSheet.flatten(screen.getByTestId('perm-scroll-first').props.style).color;

    it('says to scroll down in the warning color, takes a Deny, and opens once the end has shown', async () => {
        const end = await open();
        expect(allowableRef.current?.()).toBeNull();
        expect(screen.getByTestId('perm-scroll-first')).toHaveTextContent('Scroll down to see it all.');
        const amber = tone();
        await fireEvent.press(screen.getByTestId('perm-allow'));
        expect(onAnswer).not.toHaveBeenCalled();
        expect(tone()).toBe(amber);
        await to(end - USUAL.line);
        await settle();
        expect(allowableRef.current?.()).toBeNull();
        await to(end);
        await settle();
        expect(allowableRef.current?.()).not.toBeNull();
        expect(screen.queryByTestId('perm-scroll-first')).toBeNull();
        await to(0);
        await settle();
        expect(allowableRef.current?.()).not.toBeNull();
    });

    it('needs the first and the last line, not those between, each at any time', async () => {
        const end = await open();
        // A jump to the end, as a keyboard makes.
        const box = screen.getByTestId('perm-preview-scroll');
        await fireEvent(box, 'scroll', { nativeEvent: { contentOffset: { x: 0, y: end } } });
        await settle();
        expect(allowableRef.current?.()).not.toBeNull();
    });

    it('takes a Deny at once', async () => {
        await open();
        await fireEvent.press(screen.getByTestId('perm-deny'));
        expect(onAnswer).toHaveBeenCalledTimes(1);
    });

    it('asks for no scroll of a screen reader, which reads the box without one', async () => {
        const reader = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
        try {
            await open();
            expect(allowableRef.current?.()).not.toBeNull();
            expect(screen.queryByTestId('perm-scroll-first')).toBeNull();
        } finally {
            reader.mockRestore();
        }
    });
});
