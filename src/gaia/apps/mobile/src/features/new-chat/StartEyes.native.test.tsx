// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ThemeProvider } from '@/ui';

import { StartEyes } from './StartEyes';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('StartEyes', () => {
    it('is hidden from screen readers', async () => {
        await render(
            <ThemeProvider>
                <StartEyes text="" />
            </ThemeProvider>,
        );
        expect(screen.queryByTestId('start-eyes')).toBeNull();
        const hidden = screen.getByTestId('start-eyes', { includeHiddenElements: true });
        expect(hidden.props.accessibilityElementsHidden).toBe(true);
        expect(hidden.props.importantForAccessibility).toBe('no-hide-descendants');
        expect(screen.getByTestId('gaia-eyes-happy', { includeHiddenElements: true })).toBeTruthy();
    });

    it('draws the waiting state', async () => {
        await render(
            <ThemeProvider>
                <StartEyes text="" waiting />
            </ThemeProvider>,
        );
        expect(screen.getByTestId('gaia-eyes-wait', { includeHiddenElements: true })).toBeTruthy();
    });
});
