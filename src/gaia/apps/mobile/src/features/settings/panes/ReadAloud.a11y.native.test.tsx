// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient, type FakeClientData } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { tooSmall, touchables, unnamed, walk } from '@/test-support/a11y';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import ReadAloud from './ReadAloud';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');

const SETTINGS: NonNullable<FakeClientData['speechSettings']> = {
    voice: 'af_heart', speed: 100, auto: false, min_speed: 50, max_speed: 200,
    voices: [
        { id: 'af_heart', name: 'Heart', accent: 'american', gender: 'female', quality: 'A' },
        { id: 'am_adam', name: 'Adam', accent: 'american', gender: 'male', quality: 'B' },
    ],
};

const mount = async (speechSettings: FakeClientData['speechSettings'] = SETTINGS) => {
    const client = createFakeClient({ speechSettings });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    await render(<ReadAloud />, { wrapper });
    await screen.findByTestId('read-aloud-speed');
};

describeNative('Settings > Read aloud accessibility', () => {
    it('every control is named, has a role and holds 44 pt', async () => {
        await mount();
        const list = touchables();
        expect(list.map((x) => x.testID)).toEqual(expect.arrayContaining(['read-aloud-speed', 'read-aloud-auto']));
        expect(unnamed(list)).toEqual([]);
        expect(tooSmall(list)).toEqual([]);
    });

    it('the speed picker says its label and its current value, and that it opens a list', async () => {
        await mount();
        const speed = touchables().find((x) => x.testID === 'read-aloud-speed')!;
        expect(speed.name).toBe(`${t('readAloud.settings.speed')}: ${t('readAloud.settings.normalSpeed')}`);
        expect(speed.expanded).toBe(false);
        expect((speed.node.props as { 'aria-haspopup'?: string })['aria-haspopup']).toBe('listbox');
    });

    it('the speed list opens as a modal sheet whose options are radios with one checked', async () => {
        await mount();
        await fireEvent.press(screen.getByTestId('read-aloud-speed'));
        await waitFor(() => expect(walk().some((n) => n.props.accessibilityViewIsModal === true)).toBe(true));
        const options = touchables().filter((x) => x.role === 'radio' || x.checked !== undefined);
        expect(options.length).toBeGreaterThanOrEqual(2);
        expect(options.filter((o) => o.checked === true || o.selected === true)).toHaveLength(1);
    });

    it('Auto-read is a switch that exposes its state and flips it', async () => {
        await mount();
        const auto = () => touchables().find((x) => x.testID === 'read-aloud-auto')!;
        expect(auto().role).toBe('switch');
        expect(auto().checked).toBe(false);
        await fireEvent.press(screen.getByTestId('read-aloud-auto'));
        await waitFor(() => expect(auto().checked).toBe(true));
    });

    it("no PC voice, lede or terminal-app footnote shows: the voice is the phone's own", async () => {
        await mount();
        const text = (s: string) => walk().findIndex((n) => (n.children ?? []).some((c) => c === s));
        expect(text(t('readAloud.settings.lede'))).toBe(-1);
        expect(text(t('readAloud.settings.englishOnly'))).toBe(-1);
        expect(text(t('readAloud.settings.shared'))).toBe(-1);
        expect(screen.queryByTestId('read-aloud-voice')).toBeNull();
    });
});
