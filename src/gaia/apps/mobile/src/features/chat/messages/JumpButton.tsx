// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useT } from '@/i18n/useT';
import { IconButton, PRESSABLE_MIN_SIZE, useTheme } from '@/ui';
import { ArrowDown } from '@/ui/icons';
import { ENTER_SETTLE_MARGIN_MS } from '@/ui/motion/EnterView';
import { useMotion } from '@/ui/motion/useMotion';
import { a11yVisibility } from '@/ui/theme/a11y';

const ROW_PAD = 4;
/** The row's height when open: the button's hit area and a little air. */
export const JUMP_ROW_HEIGHT = PRESSABLE_MIN_SIZE + 2 * ROW_PAD;
/** A list area shorter than this has no room for the row. */
export const JUMP_MIN_AREA = PRESSABLE_MIN_SIZE + 16;

/**
 * The jump button on a row of its own under the messages. The row is solid and slides up over the bottom of the list,
 * which keeps its size and its offset, so the lines being read don't move. Under reduced motion it only fades.
 */
export function JumpButton({ visible, onPress, areaHeight }: { visible: boolean; onPress: () => void; areaHeight: number }) {
    const t = useT();
    const { colors } = useTheme();
    const { reduced, duration, easing } = useMotion();
    const show = visible && areaHeight >= JUMP_MIN_AREA;
    const [mounted, setMounted] = useState(show);
    if (show && !mounted) setMounted(true);
    const open = useSharedValue(0);

    useEffect(() => {
        if (!mounted) return undefined;
        const ms = reduced ? duration.fast : duration.standard;
        const [a, b, c, d] = easing;
        open.set(withTiming(show ? 1 : 0, { duration: ms, easing: Easing.bezier(a, b, c, d), reduceMotion: ReduceMotion.Never }));
        // The end state is forced, so an interrupted animation can't leave it half open.
        const settle = setTimeout(() => {
            cancelAnimation(open);
            open.set(show ? 1 : 0);
            if (!show) setMounted(false);
        }, ms + ENTER_SETTLE_MARGIN_MS);
        return () => clearTimeout(settle);
    }, [show, mounted, reduced, duration, easing, open]);

    const style = useAnimatedStyle(() => (reduced ? { height: JUMP_ROW_HEIGHT, opacity: open.value } : { height: JUMP_ROW_HEIGHT * open.value, opacity: 1 }));
    if (!mounted) return null;
    return (
        <Animated.View
            testID="jump-row"
            pointerEvents={show ? 'auto' : 'none'}
            {...a11yVisibility({ accessibilityElementsHidden: !show, importantForAccessibility: show ? 'auto' : 'no-hide-descendants' })}
            style={[{ overflow: 'hidden', backgroundColor: colors.bgPrimary }, style]}
        >
            {/* Held at the row's top, so the button rises into view as the row opens. */}
            <View style={{ height: JUMP_ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' }}>
                <IconButton icon={ArrowDown} label={t('chat.scrollBottom')} variant="filled" onPress={onPress} testID="jump-to-bottom" />
            </View>
        </Animated.View>
    );
}
