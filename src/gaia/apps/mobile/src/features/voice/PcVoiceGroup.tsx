// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import Animated, { FadeIn, FadeOut, ReduceMotion, useReducedMotion } from 'react-native-reanimated';

import { useT } from '@/i18n/useT';
import { Stack, Text } from '@/ui';
import { EnterView } from '@/ui/motion/EnterView';
import { ENTERING_ENABLED } from '@/ui/motion/layoutAnimations';

const FADE_MS = 220;
const REDUCED_FADE_MS = 120;

/** Fades in and out; under Reduce Motion the fade is shorter, never an instant change. */
export function FadeInBlock({ children, testID }: { children: ReactNode; testID?: string }) {
    const reduced = useReducedMotion();
    const ms = reduced ? REDUCED_FADE_MS : FADE_MS;
    // Android's entering can stick at opacity 0; EnterView fades in with an animated style instead.
    if (!ENTERING_ENABLED) return <EnterView kind="fade" testID={testID}>{children}</EnterView>;
    return (
        <Animated.View entering={FadeIn.duration(ms).reduceMotion(ReduceMotion.Never)} exiting={FadeOut.duration(ms).reduceMotion(ReduceMotion.Never)} testID={testID}>
            {children}
        </Animated.View>
    );
}

/** The PC's speech and voice models, grouped: they serve voice on the PC, and the phone's own voice doesn't need them. */
export function PcVoiceGroup({ children, testID = 'pc-voice-group' }: { children: ReactNode; testID?: string }) {
    const t = useT();
    return (
        <FadeInBlock testID={testID}>
            <Stack gap="sm">
                <Text role="ui" weight="semibold" accessibilityRole="header">{t('mobileApp.models.pcVoice.title')}</Text>
                <Text role="caption" tone="muted">{t('mobileApp.models.pcVoice.lede')}</Text>
                {children}
            </Stack>
        </FadeInBlock>
    );
}
