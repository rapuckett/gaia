// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';
import { useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useMotion } from '@/ui/motion';
import { GaiaEyes } from '@/ui/feedback/GaiaEyes';
import { eyesFit, startEyesState, useKeyboardHeight, useReadingAlong } from './startEyes';

const SCALE = 3;
const BLOCK = 16 * SCALE;
const GAP = 8;

/** GAIA's eyes above the start greeting: they greet, read along while the user types, and fold away when the keyboard leaves no room. */
export function StartEyes({ text, waiting = false }: { text: string; waiting?: boolean }) {
    const reading = useReadingAlong(text);
    const { height: windowHeight } = useWindowDimensions();
    const keyboard = useKeyboardHeight();
    const { duration } = useMotion();
    const room = useSharedValue(1);
    const fits = eyesFit(windowHeight, keyboard);
    useEffect(() => {
        room.value = withTiming(fits ? 1 : 0, { duration: duration.fast });
    }, [fits, room, duration.fast]);
    const style = useAnimatedStyle(() => ({ height: (BLOCK + GAP) * room.value, opacity: room.value, overflow: 'hidden' }));
    return (
        <Animated.View style={style} testID="start-eyes" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden pointerEvents="none">
            <GaiaEyes state={startEyesState({ reading, waiting })} scale={SCALE} />
        </Animated.View>
    );
}
