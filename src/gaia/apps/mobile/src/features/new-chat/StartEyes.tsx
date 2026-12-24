// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { EyesState } from '@webui/components/gaiaEyesSheet';
import { useEffect, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { GaiaEyes } from '@/features/chat/eyes/GaiaEyes';
import { useMotion } from '@/ui/motion';

import { eyesFit, startEyesState, useKeyboardHeight, useReadingAlong } from './startEyesState';

const SCALE = 3;
const BLOCK = 16 * SCALE;
const GAP = 8;

/** GAIA's eyes above the start greeting: they greet, read along while the user types, and fold away when the keyboard, or messages waiting (`crowded`), leave no room. */
export function StartEyes({ text, waiting = false, crowded = false }: { text: string; waiting?: boolean; crowded?: boolean }) {
    const wanted = startEyesState({ reading: useReadingAlong(text), waiting });
    const { height: windowHeight } = useWindowDimensions();
    const keyboard = useKeyboardHeight();
    const { duration } = useMotion();
    const room = useSharedValue(1);
    const fade = useSharedValue(1);
    const [shown, setShown] = useState<EyesState>(wanted);
    const fits = !crowded && eyesFit(windowHeight, keyboard);

    useEffect(() => {
        room.value = withTiming(fits ? 1 : 0, { duration: duration.fast });
    }, [fits, room, duration.fast]);

    // A new expression cross-fades; it never cuts.
    useEffect(() => {
        if (wanted === shown) return undefined;
        fade.value = withTiming(0, { duration: duration.fast });
        const swap = setTimeout(() => {
            setShown(wanted);
            fade.value = withTiming(1, { duration: duration.fast });
        }, duration.fast);
        return () => clearTimeout(swap);
    }, [wanted, shown, fade, duration.fast]);

    const box = useAnimatedStyle(() => ({ height: (BLOCK + GAP) * room.value, opacity: room.value, overflow: 'hidden' }));
    const eyes = useAnimatedStyle(() => ({ opacity: fade.value }));
    return (
        <Animated.View style={box} testID="start-eyes" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden pointerEvents="none">
            <Animated.View style={eyes}>
                <GaiaEyes state={shown} scale={SCALE} tone={shown === 'wait' ? 'waiting' : 'idle'} />
            </Animated.View>
        </Animated.View>
    );
}
