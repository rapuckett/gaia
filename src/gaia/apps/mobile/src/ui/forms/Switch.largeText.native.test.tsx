// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import { atFontScale } from '@/test-support/fontScale';
import { Switch, ThemeProvider } from '@/ui';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

type Node = { parent: Node | null; props: { style?: unknown } };
const styleOf = (node: Node) => StyleSheet.flatten(node.props.style as never) as { flexDirection?: string; flexWrap?: string; flex?: number } | undefined;

/** The row holding the label and the switch, and the label's own column. */
function layout() {
    let column = screen.getByText('Include subfolders') as unknown as Node;
    while (styleOf(column.parent!)?.flexDirection !== 'row') column = column.parent!;
    return { row: styleOf(column.parent!)!, column: styleOf(column)! };
}

describeNative('a switch whose label needs the width', () => {
    afterEach(() => jest.restoreAllMocks());

    it.each([
        [1, true, undefined, 1],
        [3.1, false, undefined, 1],
        [3.1, true, 'wrap', undefined],
    ] as const)('at text size %s with wrapAtLargeText=%s', async (scale, asked, wrapping, flex) => {
        atFontScale(scale);
        await render(<Switch label="Include subfolders" value={false} onValueChange={() => {}} wrapAtLargeText={asked} />, { wrapper: ThemeProvider });
        expect(layout().row.flexWrap).toBe(wrapping);
        expect(layout().column.flex).toBe(flex);
    });
});
