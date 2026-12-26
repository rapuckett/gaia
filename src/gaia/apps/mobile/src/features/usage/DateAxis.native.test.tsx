// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, View } from 'react-native';

import type { UsageReport } from '@webui/types';

import { atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui/theme/ThemeProvider';

import { DateAxis, SpeedChart } from './UsageCharts';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const wrap = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;
const DATES = ['Jan 1', 'Jan 15', 'Jan 30'];

describeNative('the dates under a chart', () => {
    afterEach(() => delete (View.prototype as unknown as { offsetWidth?: number }).offsetWidth);

    const show = async (width: number, scale: number) => {
        Object.defineProperty(View.prototype, 'offsetWidth', { configurable: true, get: () => width });
        atFontScale(scale);
        await render(<DateAxis dates={DATES} />, { wrapper: wrap });
    };
    const shown = () => DATES.filter((date) => screen.queryByText(date));
    const first = () => screen.getByText('Jan 1').props;

    it('are all three on one line when they fit', async () => {
        await show(320, 1);
        expect(shown()).toEqual(DATES);
        expect(first().numberOfLines).toBe(1);
    });

    it('lose the middle one first', async () => {
        await show(264, 3.1);
        expect(shown()).toEqual(['Jan 1', 'Jan 30']);
        expect(first().maxFontSizeMultiplier).toBeUndefined();
    });

    it('are drawn smaller when even the two ends do not fit', async () => {
        await show(150, 3.1);
        expect(shown()).toEqual(['Jan 1', 'Jan 30']);
        expect(first().maxFontSizeMultiplier).toBeDefined();
        expect(first().numberOfLines).toBe(1);
    });
});

describeNative('the speed chart’s slower band', () => {
    it('is labeled on one line at large text', async () => {
        atFontScale(3.1);
        const days = DATES.map((date, i) => ({ date: `2026-01-0${i + 1}`, tokens_per_second: 40, answers: 1, slower: i === 2 }));
        const report = { by_day: days.map((d) => ({ date: d.date })) } as unknown as UsageReport;
        await render(<SpeedChart report={report} series={[{ model: 'm', prompt_band: 'short', days }]} summary="speed" />, { wrapper: wrap });
        const hidden = { includeHiddenElements: true };
        await fireEvent(screen.getByTestId('usage-speed-chart-touch', hidden).parent!, 'layout', { nativeEvent: { layout: { width: 250, height: 160 } } });
        const label = screen.getByText('Slower', hidden).props;
        expect(label.numberOfLines).toBe(1);
        expect(label.maxFontSizeMultiplier).toBeDefined();
    });
});
