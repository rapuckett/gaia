// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { atFontScale } from '@/test-support/fontScale';
import { Text, ThemeProvider, type TextProps } from '@/ui';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const capOf = async (props: TextProps) => {
    await render(<Text {...props}>Notifications on this phone</Text>, { wrapper: ThemeProvider });
    return screen.getByText('Notifications on this phone').props.maxFontSizeMultiplier;
};

describeNative("a card's title at the largest text sizes", () => {
    beforeEach(() => atFontScale(3.1));
    afterEach(() => jest.restoreAllMocks());

    it.each([undefined, 'body', 'ui'] as const)('stops at 2x (role %s)', async (role) => {
        expect(await capOf({ role, weight: 'semibold', accessibilityRole: 'header' })).toBe(2);
    });

    it.each<[string, TextProps]>([
        ['body text', { role: 'ui' }],
        ['a semibold value', { role: 'ui', weight: 'semibold' }],
        ['a heading inside an answer', { weight: 'semibold', accessibilityRole: 'header', selectable: true }],
        ['a small section label', { role: 'label', weight: 'semibold', accessibilityRole: 'header' }],
    ])('leaves %s alone', async (_what, props) => {
        expect(await capOf(props)).toBeUndefined();
    });

    it("keeps a caller's own cap", async () => {
        expect(await capOf({ role: 'ui', weight: 'semibold', accessibilityRole: 'header', maxScale: 1.6 })).toBe(1.6);
    });
});
