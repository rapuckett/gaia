// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { fakeOfflineEngine, READY_FOLDER } from '@/test-support/fakeOfflineEngine';
import { ThemeProvider } from '@/ui';

import { LicenseDetailScreen } from './LicenseDetailScreen';
import { LicensesScreen } from './LicensesScreen';
import { noticeId } from './notices';

let mockNative: ReturnType<typeof fakeOfflineEngine>['native'] | null = null;
jest.mock('../../../optional-modules/gaia-offline-engine', () => ({ offlineEngine: () => mockNative }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args), back: jest.fn(), canGoBack: () => true, replace: jest.fn() } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

function wrapper({ children }: { children: ReactNode }) {
    return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>{children}</ThemeProvider>
        </SafeAreaProvider>
    );
}

afterEach(() => {
    mockNative = null;
    mockPush.mockClear();
});

describeNative('Open source licenses list', () => {
    it('shows the lede and a bare search field, and a row for a package with its version and license', async () => {
        await render(<LicensesScreen initialQuery="zustand" />, { wrapper });
        expect(await screen.findByText('GAIA uses these open source packages. Tap one to read its license.')).toBeTruthy();
        expect(screen.getByPlaceholderText('Search packages')).toBeTruthy();
        const row = await screen.findByTestId(`license-row-${noticeId('zustand', '5.1.0')}`);
        expect(row).toHaveTextContent(/zustand\W*5\.1\.0\W+MIT/);
    });

    it('filters by name and says when nothing matches', async () => {
        await render(<LicensesScreen />, { wrapper });
        await fireEvent.changeText(await screen.findByTestId('licenses-search'), 'zustand');
        expect(await screen.findByTestId(`license-row-${noticeId('zustand', '5.1.0')}`)).toBeTruthy();
        expect(screen.queryByTestId(`license-row-${noticeId('react', '19.3.0')}`)).toBeNull();
        await fireEvent.changeText(screen.getByTestId('licenses-search'), 'zzzz-no-such');
        expect(await screen.findByTestId('licenses-none')).toBeTruthy();
    });

    it('gives a long scoped name two lines, and cuts it in the middle only beyond that', async () => {
        await render(<LicensesScreen initialQuery="async-storage" />, { wrapper });
        const title = await screen.findByText(/@react-native-async-storage\/async-storage/);
        expect(title.props.numberOfLines).toBe(2);
        expect(title.props.ellipsizeMode).toBe('middle');
    });

    it('opens the detail route with the package id', async () => {
        await render(<LicensesScreen initialQuery="zustand" />, { wrapper });
        await fireEvent.press(await screen.findByTestId(`license-row-${noticeId('zustand', '5.1.0')}`));
        expect(mockPush).toHaveBeenCalledWith({ pathname: '/settings/licenses/[pkg]', params: { pkg: 'zustand@5.1.0' } });
    });

    it('leaves the native libraries out of a build without the offline engine', async () => {
        await render(<LicensesScreen initialQuery="tensorfold" />, { wrapper });
        expect(await screen.findByTestId('licenses-none')).toBeTruthy();
        expect(screen.queryByTestId(`license-row-${noticeId('TensorFold', 'dfc9e456c')}`)).toBeNull();
    });

    it('lists the native libraries in a build that links the offline engine', async () => {
        mockNative = fakeOfflineEngine(READY_FOLDER).native;
        await render(<LicensesScreen initialQuery="tensorfold" />, { wrapper });
        expect(await screen.findByTestId(`license-row-${noticeId('TensorFold', 'dfc9e456c')}`)).toHaveTextContent(/dfc9e456c\W+Apache-2\.0/);
    });
});

describeNative('Open source license detail', () => {
    it('shows the package meta line, the full license text and the copyright line', async () => {
        mockNative = fakeOfflineEngine(READY_FOLDER).native;
        await render(<LicenseDetailScreen id={noticeId('llama.cpp', 'b13171')} />, { wrapper });
        const meta = await screen.findByTestId('license-meta');
        expect(meta).toHaveTextContent(/b13171\W+MIT/);
        expect(screen.getByTestId('license-text')).toHaveTextContent(/Permission is hereby granted/);
        expect(screen.getByTestId('license-copyright')).toHaveTextContent(/The ggml authors/);
    });

    it('says so for a package this build does not contain', async () => {
        await render(<LicenseDetailScreen id={noticeId('TensorFold', 'dfc9e456c')} />, { wrapper });
        expect(await screen.findByTestId('license-missing')).toHaveTextContent("This package isn't in this build.");
    });
});
