// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { atFontScale } from '@/test-support/fontScale';
import { Text, ThemeProvider, TitleBar } from '@/ui';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

type Node = { parent: Node | null; props: Record<string, unknown> };
const inRow = (node: Node) => (StyleSheet.flatten(node.props.style as never) as { flexDirection?: string } | undefined)?.flexDirection === 'row';

/** Whether the title and the button share a row. */
async function sideBySide(scale: number) {
    atFontScale(scale);
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <TitleBar end={<Text>Close</Text>}>
                    <Text role="title">File browser</Text>
                </TitleBar>
            </ThemeProvider>
        </SafeAreaProvider>,
    );
    const rows: Node[] = [];
    for (let node = screen.getByText('Close') as unknown as Node | null; node; node = node.parent) if (inRow(node)) rows.push(node);
    for (let node = screen.getByText('File browser') as unknown as Node | null; node; node = node.parent) if (rows.includes(node)) return true;
    return false;
}

describeNative("a page's top bar with a title and a button", () => {
    afterEach(() => jest.restoreAllMocks());

    it('keeps them on one row at the usual text size', async () => {
        expect(await sideBySide(1)).toBe(true);
    });

    it('puts the title under the button at large text', async () => {
        expect(await sideBySide(3.1)).toBe(false);
    });
});
