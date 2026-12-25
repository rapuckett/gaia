// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useT } from '@/i18n/useT';
import { COMPACT_HEIGHT } from '@/platform/layout';
import { inDemo, useDemoStore, useInDemo } from '@/state/demo';
import { IconButton, Presence, Pressable, Row, Text, useMotion, useTheme, VScrollFade } from '@/ui';
import { X } from '@/ui/icons';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { LeaveDemoSheet } from './DemoPill';
import { useLeaveDemo } from './useLeaveDemo';

/** The most of the window the note takes until the chat has measured its room. */
const FIRST_MAX_FRACTION = 0.25;
/** About two lines and the buttons' height: less than half a small room when it must be, so there is something to read and scroll. */
const LEAST_HEIGHT = 96;

/** The note's height limit in a chat with `room` points above its message box: half, so the chat shows too. */
export const introMax = (room: number) => Math.max(0, Math.floor(Math.max(room / 2, Math.min(room - 1, LEAST_HEIGHT))));

/** The note's tint as it shows on the page, for the fades: a see-through color would darken nothing under them. */
function onPage(tint: string, page: string): string {
    const [r = 0, g = 0, b = 0, alpha = 1] = (tint.match(/[\d.]+/g) ?? []).map(Number);
    const under = [1, 3, 5].map((at) => parseInt(page.slice(at, at + 2), 16));
    return `rgb(${[r, g, b].map((c, i) => Math.round(c * alpha + under[i]! * (1 - alpha))).join(', ')})`;
}

interface DemoIntroProps {
    /** Points between the chat's header and its message box, which the note and the transcript share. */
    room?: number;
    /** Told the note's height, 0 once it is gone. */
    onHeight?(height: number): void;
}

/** Under the header of the first chat the demo opens: what this is. Closed once, it stays closed until GAIA starts again. */
export function DemoIntro(props: DemoIntroProps) {
    return useInDemo() ? <Intro {...props} /> : null;
}

const markSeen = () => {
    if (inDemo()) useDemoStore.setState({ introSeen: true });
};

function Intro({ room, onHeight }: DemoIntroProps) {
    const t = useT();
    const { colors, radius, space } = useTheme();
    const { reduced, duration, easing } = useMotion();
    // Large text fills a tall window as a small one would, and the message box needs its room.
    const { height, fontScale } = useWindowDimensions();
    const short = height / Math.min(TITLE_MAX_FONT_SCALE, Math.max(1, fontScale)) < COMPACT_HEIGHT;
    const seen = useDemoStore((s) => s.introSeen);
    const leave = useLeaveDemo();
    const [confirming, setConfirming] = useState(false);
    const max = room === undefined ? Math.round(height * FIRST_MAX_FRACTION) : introMax(room);
    // The card's borders and the gap under it.
    const textMax = Math.max(0, max - space.sm - 2);
    useEffect(() => {
        if (seen) onHeight?.(0);
    }, [seen, onHeight]);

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
                        onLayout={(e) => {
                            measured.set(e.nativeEvent.layout.height);
                            onHeight?.(e.nativeEvent.layout.height);
                        }}
                        style={{ flexShrink: 0, paddingHorizontal: space.lg, paddingBottom: space.sm }}
                    >
                        <View testID="demo-intro" style={{ flexDirection: 'row', alignItems: 'flex-start', backgroundColor: colors.accentDim2, borderWidth: 1, borderColor: colors.borderLight, borderRadius: radius.md, paddingStart: space.md }}>
                            <VScrollFade maxHeight={textMax} background={onPage(colors.accentDim2, colors.bgPrimary)} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }} keyboardShouldPersistTaps="handled" testID="demo-intro-text">
                                <View style={{ paddingTop: short ? 0 : space.sm }}>
                                    <Row wrap>
                                        {/* A short window's one line sits beside the link; a narrow one's two need the space themselves. */}
                                        <View style={{ maxWidth: '100%', marginEnd: space.md, paddingVertical: short ? space.sm : 0 }}>
                                            <Text role="label" tone="secondary" maxScale={TITLE_MAX_FONT_SCALE}>
                                                {t(short ? 'mobileApp.demo.bodyShort' : 'mobileApp.demo.body')}
                                            </Text>
                                        </View>
                                        <View style={{ maxWidth: '100%' }}>
                                            <Pressable onPress={() => (useDemoStore.getState().changed ? setConfirming(true) : leave(true))} testID="demo-intro-pair">
                                                <Text role="label" weight="semibold" tone="accent" maxScale={TITLE_MAX_FONT_SCALE}>
                                                    {t('mobileApp.demo.pair')}
                                                </Text>
                                            </Pressable>
                                        </View>
                                    </Row>
                                </View>
                            </VScrollFade>
                            <IconButton icon={X} size="sm" label={t('banner.dismiss')} onPress={close} testID="demo-intro-close" />
                        </View>
                    </View>
                </Animated.View>
            </Presence>
            <LeaveDemoSheet open={confirming} onClose={() => setConfirming(false)} start="leave" pairNext />
        </>
    );
}
