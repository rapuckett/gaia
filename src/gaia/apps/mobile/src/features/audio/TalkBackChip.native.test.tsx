// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ChipFitContext } from '@/features/composer/ChipFitContext';
import { translator } from '@/i18n/useT';
import { UIProvider } from '@/ui';

import { TalkBackChip } from './TalkBackChip';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const FRAME = { frame: { x: 0, y: 0, width: 320, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const opts = { includeHiddenElements: true };

const show = (room: number) =>
    render(
        <SafeAreaProvider initialMetrics={FRAME}>
            <UIProvider>
                <ChipFitContext.Provider value={{ collapsed: [], report: () => undefined, room }}>
                    <TalkBackChip reading />
                </ChipFitContext.Provider>
            </UIProvider>
        </SafeAreaProvider>,
    );

describeNative('TalkBackChip', () => {
    it('keeps its words where the whole chip fits beside Send', async () => {
        await show(240);
        await fireEvent(screen.getByTestId('talk-back-chip-measure', opts), 'layout', { nativeEvent: { layout: { width: 180, height: 32 } } });
        expect(screen.getAllByText(t('mobileApp.voice.readingChip'), opts)).toHaveLength(2);
        expect(screen.getAllByTestId('talk-back-chip-stop', opts)).toHaveLength(2);
    });

    it('drops its words but keeps the ✕ where the row is narrower than the chip, as at 320 dp', async () => {
        await show(150);
        await fireEvent(screen.getByTestId('talk-back-chip-measure', opts), 'layout', { nativeEvent: { layout: { width: 180, height: 32 } } });
        // Only the off-screen measuring copy still holds the label.
        expect(screen.getAllByText(t('mobileApp.voice.readingChip'), opts)).toHaveLength(1);
        expect(screen.getAllByTestId('talk-back-chip-stop', opts)).toHaveLength(2);
        const chip = screen.getByTestId('talk-back-chip');
        expect(chip.props.accessibilityLabel).toBe(t('mobileApp.voice.readingChip.label'));
    });
});
