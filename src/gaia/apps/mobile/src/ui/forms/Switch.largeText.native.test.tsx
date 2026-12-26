// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import { atFontScale } from '@/test-support/fontScale';
import { Switch, ThemeProvider, type SwitchProps } from '@/ui';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

type Node = { parent: Node | null; props: Record<string, unknown> };
const styleOf = (node: Node) => StyleSheet.flatten(node.props.style as never) as { flexDirection?: string; flexWrap?: string; flex?: number; width?: string; minHeight?: number } | undefined;

/** The row holding the label and the switch, and the label's own column. */
function layout(label = 'Include subfolders') {
    let column = screen.getByText(label) as unknown as Node;
    while (styleOf(column.parent!)?.flexDirection !== 'row') column = column.parent!;
    return { row: styleOf(column.parent!)!, column: styleOf(column)! };
}

const sized = (width: number) => ({ nativeEvent: { layout: { width, height: 0, x: 0, y: 0 } } });

/** The row is 288 pt wide (320 less the margins) and the longest word `word` pt. */
async function show(scale: number, word: number, props: Partial<SwitchProps> = {}) {
    atFontScale(scale);
    await render(<Switch label="Include subfolders" value={false} onValueChange={() => {}} {...props} />, { wrapper: ThemeProvider });
    const ruler = screen.queryByTestId('switch-word-ruler', { includeHiddenElements: true });
    if (!ruler) return null;
    await act(async () => {
        fireEvent(screen.getByTestId('switch-row', { includeHiddenElements: true }), 'layout', sized(288));
        fireEvent(ruler, 'layout', sized(word));
    });
    return ruler;
}

describeNative('a switch at large text', () => {
    afterEach(() => jest.restoreAllMocks());

    it('goes under a label with a word too long to share the line', async () => {
        await show(3.1, 250);
        expect(layout().row.flexWrap).toBe('wrap');
        expect(layout().column.width).toBe('100%');
    });

    it('stays beside a label whose words all fit', async () => {
        await show(3.1, 150);
        expect(layout().row.flexWrap).toBeUndefined();
        expect(layout().column.flex).toBe(1);
    });

    it('counts the lock mark as taking room', async () => {
        await show(3.1, 215);
        expect(layout().column.flex).toBe(1);
    });

    it('goes under a locked switch sooner, the lock mark beside it', async () => {
        await show(3.1, 215, { locked: { reason: 'Set by your PC' } });
        expect(layout().column.width).toBe('100%');
        fireEvent.press(screen.getByRole('switch'));
        expect(await screen.findByText('Set by your PC')).toBeTruthy();
    });

    /** Whether the text sits in the label's column, beside or above the switch. */
    const besideSwitch = (text: string) => {
        for (let node = screen.getByText(text) as unknown as Node | null; node; node = node.parent) {
            if (styleOf(node)?.flex === 1 || styleOf(node)?.width === '100%') return true;
        }
        return false;
    };

    it.each([false, true])('puts the switch right under its label, the description after it (descriptionBelow=%s)', async (descriptionBelow) => {
        await show(3.1, 250, { description: 'Folders inside the one you pick.', descriptionBelow });
        expect(layout().column.width).toBe('100%');
        expect(besideSwitch('Folders inside the one you pick.')).toBe(false);
    });

    it('gives a description with a word too long its own full line, the switch staying beside its label', async () => {
        await show(3.1, 150, { description: 'CPU, temperature and power.' });
        await act(async () => fireEvent(screen.getByTestId('switch-description-ruler', { includeHiddenElements: true }), 'layout', sized(250)));
        expect(layout().row.flexWrap).toBeUndefined();
        expect(besideSwitch('CPU, temperature and power.')).toBe(false);
    });

    it('measures each word of a label and of its English, one to a line', async () => {
        await show(3.1, 250, { label: '\u2067تضمين المجلدات\u2069 \u2066(Include subfolders)\u2069' });
        for (const words of ['تضمين\nالمجلدات', '(Include\nsubfolders)']) {
            expect(screen.getByText(words, { includeHiddenElements: true, normalizer: (text) => text })).toBeTruthy();
        }
    });

    const unseen = () => StyleSheet.flatten(screen.getByTestId('switch-field', { includeHiddenElements: true }).props.style as never) as { opacity?: number } | undefined;

    it('stays unseen until the row and every word are measured', async () => {
        atFontScale(3.1);
        await render(<Switch label="Include subfolders" description="Inside the one you pick." value={false} onValueChange={() => {}} />, { wrapper: ThemeProvider });
        const measure = (testID: string, width: number) => act(async () => fireEvent(screen.getByTestId(testID, { includeHiddenElements: true }), 'layout', sized(width)));
        expect(unseen()?.opacity).toBe(0);
        await measure('switch-row', 288);
        await measure('switch-word-ruler', 250);
        expect(unseen()?.opacity).toBe(0);
        await measure('switch-description-ruler', 100);
        expect(unseen()?.opacity).toBeUndefined();
        await measure('switch-word-ruler', 100);
        expect(unseen()?.opacity).toBeUndefined();
    });

    it('shows anyway when no layout event comes', async () => {
        jest.useFakeTimers();
        try {
            atFontScale(3.1);
            await render(<Switch label="Include subfolders" value={false} onValueChange={() => {}} />, { wrapper: ThemeProvider });
            expect(unseen()?.opacity).toBe(0);
            await act(async () => jest.advanceTimersByTime(500));
            expect(unseen()?.opacity).toBeUndefined();
        } finally {
            jest.useRealTimers();
        }
    });

    it('is never hidden at the usual text size', async () => {
        await show(1, 250);
        expect(unseen()?.opacity).toBeUndefined();
    });

    it('is untouched at the usual text size', async () => {
        expect(await show(1, 250)).toBeNull();
        expect(layout().row.flexWrap).toBeUndefined();
        expect(layout().column.flex).toBe(1);
    });
});
