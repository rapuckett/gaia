// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { contrast, DEFAULT_CUSTOM, mix } from '@webui/utils/palette.core';

import { UIProvider, useTheme, type Theme } from '@/ui';
import { themeColors, type AppearancePaletteId, type Scheme } from '@/ui/theme/appearance';
import { palettes, type ColorRole } from '@/ui/tokens/generated';

import { AgentAlertBox } from './AgentAlertBox';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

/** What an rgba wash paints over an opaque color. */
function over(wash: string, base: string): string {
    const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(wash);
    if (!m) throw new Error(`expected rgba(), got ${wash}`);
    const hex = `#${[m[1]!, m[2]!, m[3]!].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
    return mix(base, hex, Number(m[4]));
}

describeNative('AgentAlertBox', () => {
    it.each(['warning', 'danger'] as const)('%s lays its tint over the opaque page color', async (tone) => {
        let colors!: Theme['colors'];
        function Probe() {
            colors = useTheme().colors;
            return <Text>in</Text>;
        }
        await render(
            <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                <UIProvider><AgentAlertBox tone={tone} testID="box"><Probe /></AgentAlertBox></UIProvider>
            </SafeAreaProvider>,
        );
        expect(StyleSheet.flatten(screen.getByTestId('box').props.style).backgroundColor).toBe(colors.bgPrimary);
        expect(StyleSheet.flatten(screen.getByTestId('box-tint').props.style).backgroundColor).toBe(tone === 'warning' ? colors.accentYellowDim : colors.dangerDim);
    });
});

describe('text on the box meets WCAG AA', () => {
    const ids: AppearancePaletteId[] = ['default', 'custom', ...(Object.keys(palettes) as AppearancePaletteId[])];
    const text: [ColorRole, ColorRole[]][] = [
        ['accentYellowDim', ['accentYellow', 'textPrimary', 'textSecondary', 'danger']],
        ['dangerDim', ['danger', 'textPrimary', 'textSecondary']],
    ];
    it.each(ids.flatMap((id) => (['light', 'dark'] as Scheme[]).map((scheme) => [id, scheme] as const)))('%s %s', (id, scheme) => {
        const roles = themeColors(scheme, id, DEFAULT_CUSTOM);
        const low = text.flatMap(([wash, tones]) => tones.map((fg) => ({ wash, fg, ratio: contrast(roles[fg], over(roles[wash], roles.bgPrimary)) }))).filter((p) => p.ratio < 4.5);
        expect(low).toEqual([]);
    });
});
