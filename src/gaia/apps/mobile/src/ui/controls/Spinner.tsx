// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { toneColor, type Tone } from '../theme/tone';

export interface SpinnerProps {
    size?: 'sm' | 'md';
    tone?: Tone;
    /** Names the wait for a screen reader, which hears it once when the spinner appears. Leave it out beside text that already says it. */
    accessibilityLabel?: string;
    /** Fills a square of this many points, so it can stand where an icon of that size was without moving its neighbors. */
    box?: number;
}

const SMALL_SPINNER = 20;

// Android speaks a live region on its own; iOS needs the announcement.
export function useAnnounceOnIos(label?: string) {
    useEffect(() => {
        if (label && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(label);
    }, [label]);
}

export function Spinner({ size = 'md', tone = 'secondary', accessibilityLabel, box }: SpinnerProps) {
    const { colors } = useTheme();
    useAnnounceOnIos(accessibilityLabel);
    const indicator = (
        <ActivityIndicator
            size={size === 'sm' ? 'small' : 'large'}
            color={toneColor(colors, tone)}
            {...(accessibilityLabel ? { accessible: true, accessibilityRole: 'progressbar' as const, accessibilityLabel, accessibilityLiveRegion: 'polite' as const } : null)}
            {...(box ? { style: { transform: [{ scale: box / SMALL_SPINNER }] } } : null)}
        />
    );
    if (!box) return indicator;
    return <View testID="spinner-box" style={{ width: box, height: box, alignItems: 'center', justifyContent: 'center' }}>{indicator}</View>;
}
