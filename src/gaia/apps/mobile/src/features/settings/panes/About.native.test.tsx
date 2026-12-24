// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';

import About from './About';

let mockUrl: string | null = null;
jest.mock('@/features/about/privacyPolicy', () => ({
    get PRIVACY_POLICY_URL() {
        return mockUrl;
    },
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0' } } }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('About', () => {
    it('links the privacy policy only once it has an address', async () => {
        const label = translator('en')('mobileApp.about.privacy');
        const view = await render(<About />, { wrapper: ThemeProvider });
        expect(screen.queryByText(label)).toBeNull();
        await view.unmount();

        mockUrl = 'https://example.com/privacy';
        await render(<About />, { wrapper: ThemeProvider });
        expect(screen.getByText(label)).toBeTruthy();
    });
});
