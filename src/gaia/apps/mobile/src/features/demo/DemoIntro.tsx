// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useT } from '@/i18n/useT';
import { COMPACT_HEIGHT } from '@/platform/layout';
import { inDemo, useDemoStore, useInDemo } from '@/state/demo';
import { IconButton, Presence, Pressable, Row, Text, useMotion, useTheme } from '@/ui';
import { X } from '@/ui/icons';

import { LeaveDemoSheet } from './DemoPill';
import { useLeaveDemo } from './useLeaveDemo';

/** Under the header of the first chat the demo opens: what this is. Closed once, it stays closed until GAIA starts again. */
export function DemoIntro() {
    return useInDemo() ? <Intro /> : null;
}

const markSeen = () => {
    if (inDemo()) useDemoStore.setState({ introSeen: true });
};

function Intro() {
    const t = useT();
    const { colors, radius, space } = useTheme();
    const { reduced, duration, easing } = useMotion();
    // Large text fills a tall window as a small one would, and the message box needs its room.
    const { height, fontScale } = useWindowDimensions();
    const short = height / Math.max(1, fontScale) < COMPACT_HEIGHT;
    const seen = useDemoStore((s) => s.introSeen);
    const leave = useLeaveDemo();
    const [confirming, setConfirming] = useState(false);

    // Folds in the layout before it is removed, so the chat follows its edge up instead of jumping.
    const open = useSharedValue(1);
    const measured = useSharedValue(0);
    const fold = useAnimatedStyle(() => (open.value < 1 ? { opacity: open.value, height: measured.value * open.value } : { opacity: 1 }));
    const close = () => {
        if (reduced) {
            markSeen();
            return;
        }
        open.set(withTiming(0, { duration: duration.standard, easing: Easing.bezier(easing[0], easing[1], easing[2], easing[3]) }));
        setTimeout(markSeen, duration.standard);
    };

    return (
        <>
            <Presence show={!seen} kind="height">
                <Animated.View style={[{ overflow: 'hidden' }, fold]}>
                    <View
                        onLayout={(e) => measured.set(e.nativeEvent.layout.height)}
                        style={{ flexShrink: 0, paddingHorizontal: space.lg, paddingBottom: space.sm }}
                    >
                        <View testID="demo-intro" style={{ flexDirection: 'row', alignItems: 'flex-start', backgroundColor: colors.accentDim2, borderWidth: 1, borderColor: colors.borderLight, borderRadius: radius.md, paddingStart: space.md }}>
                            <View style={{ flex: 1, minWidth: 0, paddingTop: short ? 0 : space.sm }}>
                                <Row wrap>
                                    {/* A short window's one line sits beside the link; a narrow one's two need the space themselves. */}
                                    <View style={{ maxWidth: '100%', marginEnd: space.md, paddingVertical: short ? space.sm : 0 }}>
                                        <Text role="label" tone="secondary">
                                            {t(short ? 'mobileApp.demo.bodyShort' : 'mobileApp.demo.body')}
                                        </Text>
                                    </View>
                                    <Pressable onPress={() => (useDemoStore.getState().changed ? setConfirming(true) : leave(true))} testID="demo-intro-pair">
                                        <Text role="label" weight="semibold" tone="accent">
                                            {t('mobileApp.demo.pair')}
                                        </Text>
                                    </Pressable>
                                </Row>
                            </View>
                            <IconButton icon={X} size="sm" label={t('banner.dismiss')} onPress={close} testID="demo-intro-close" />
                        </View>
                    </View>
                </Animated.View>
            </Presence>
            <LeaveDemoSheet open={confirming} onClose={() => setConfirming(false)} start="leave" pairNext />
        </>
    );
}
