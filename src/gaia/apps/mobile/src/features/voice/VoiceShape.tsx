// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
    cancelAnimation,
    Easing,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withRepeat,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';

import { useTheme } from '@/ui';

export type ShapeState = 'warming' | 'listening' | 'thinking' | 'speaking' | 'paused';

export const SHAPE_SIZE = 200;
const R = SHAPE_SIZE * 0.23;

interface VoiceShapeProps {
    state: ShapeState;
    /** The live level, 0..1: the mic while listening, the speech while speaking. Ignored under Reduce Motion. */
    level: SharedValue<number>;
}

/**
 * One look per state, so you can tell who has the floor without reading. Under Reduce Motion nothing spins or
 * follows the level: only the color and size change between states.
 */
export function VoiceShape({ state, level }: VoiceShapeProps) {
    const { colors } = useTheme();
    const reduced = useReducedMotion();
    const turn = useSharedValue(0);
    const spins = !reduced && (state === 'warming' || state === 'thinking');

    useEffect(() => {
        if (!spins) {
            cancelAnimation(turn);
            turn.value = 0;
            return;
        }
        turn.value = withRepeat(withTiming(360, { duration: state === 'thinking' ? 2100 : 2800, easing: Easing.linear }), -1, false);
        return () => cancelAnimation(turn);
    }, [spins, state, turn]);

    const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }));
    const follows = !reduced && (state === 'listening' || state === 'speaking');
    const grow = useAnimatedStyle(() => ({ transform: [{ scale: follows ? 1 + (state === 'speaking' ? 0.28 : 0.6) * level.value : 1 }] }));

    const disc = (d: number, color: string, extra?: object) => ({ position: 'absolute' as const, width: d, height: d, borderRadius: d / 2, backgroundColor: color, ...extra });
    const arc = (d: number, color: string, width: number) => ({
        position: 'absolute' as const,
        width: d,
        height: d,
        borderRadius: d / 2,
        borderWidth: width,
        borderColor: 'transparent',
        borderTopColor: color,
    });

    return (
        <View
            style={{ width: SHAPE_SIZE, height: SHAPE_SIZE, alignItems: 'center', justifyContent: 'center' }}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            testID={`voice-shape-${state}`}
        >
            {state === 'warming' ? (
                <>
                    <View style={disc(R * 0.84, colors.textMuted, { opacity: 0.25 })} />
                    <Animated.View style={[arc(R * 1.64, colors.textMuted, 2), { opacity: 0.6 }, spin]} />
                </>
            ) : null}
            {state === 'listening' ? (
                <>
                    <Animated.View style={[disc(R * 2.2, colors.accentBlueDim), grow]} />
                    <View style={disc(R * 1.9, colors.bgTertiary, { borderWidth: 2, borderColor: colors.accentBlueDim, borderStyle: 'dashed' })} />
                    <Animated.View style={[disc(R * 0.4, colors.accentBlue), grow]} />
                </>
            ) : null}
            {state === 'thinking' ? (
                <>
                    <View style={disc(R * 0.84, colors.accentSolid, { opacity: 0.9 })} />
                    <Animated.View style={[arc(R * 1.64, colors.accentSolid, 2.5), { opacity: 0.85 }, spin]} />
                    <Animated.View style={[arc(R * 2.1, colors.accentSolid, 2), { opacity: 0.35, transform: [{ rotate: '160deg' }] }]} />
                </>
            ) : null}
            {state === 'speaking' ? (
                <>
                    <Animated.View style={[disc(R * 2.6, colors.accentDim2), grow]} />
                    <Animated.View style={[disc(R * 1.64, colors.accentSolid), grow]} />
                </>
            ) : null}
            {state === 'paused' ? (
                <>
                    <View style={disc(R * 1.64, 'transparent', { borderWidth: 1.5, borderColor: colors.border })} />
                    <View style={disc(R * 0.84, colors.border, { opacity: 0.35 })} />
                </>
            ) : null}
        </View>
    );
}
