// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';

import { AccountAddress } from './ConnectorAccounts';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const EMAIL = 'avery.lee@example.com';
const shown = () => screen.getByLabelText(EMAIL);

afterEach(() => jest.restoreAllMocks());

describeNative('an account address on a connector card', () => {
    it('stays one line, cut in the middle, below the accessibility text sizes', async () => {
        atFontScale(1.35);
        await render(<AccountAddress address={EMAIL} role="caption" />, { wrapper: ThemeProvider });
        expect(shown().props.numberOfLines).toBeDefined();
        expect(shown().props.ellipsizeMode).toBe('middle');
    });

    it('wraps at its @ and dots from them on', async () => {
        atFontScale(1.6);
        await render(<AccountAddress address={EMAIL} role="caption" />, { wrapper: ThemeProvider });
        expect(shown().props.numberOfLines).toBeUndefined();
        expect(JSON.stringify(screen.toJSON())).toContain('avery\u200B.lee@\u200Bexample\u200B.com');
    });
});
