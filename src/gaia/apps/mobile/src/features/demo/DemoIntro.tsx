// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { glossParts, stripIsolates } from '@webui/i18n/registry';

import { useT } from '@/i18n/useT';
import { COMPACT_HEIGHT } from '@/platform/layout';
import { inDemo, useDemoStore, useInDemo } from '@/state/demo';
import { IconButton, Presence, Pressable, Row, Text, useMotion, useTheme, type TextProps } from '@/ui';
import { X } from '@/ui/icons';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { LeaveDemoSheet } from './DemoPill';
import { useLeaveDemo } from './useLeaveDemo';

interface DemoIntroProps {
    /** Told the note's height, 0 once it is gone. */
    onHeight?(height: number): void;
}

/** Under the header of the first chat the demo opens: what this is. Closed once, it stays closed until GAIA starts again. */
export function DemoIntro(props: DemoIntroProps) {
    return useInDemo() ? <Intro {...props} /> : null;
}

/** The English under a translated line grows less than the line itself, or the two would fill a small screen. */
const GLOSS_MAX_FONT_SCALE = 1.5;

function Words({ children, weight, tone }: { children: string } & Pick<TextProps, 'weight' | 'tone'>) {
    const parts = glossParts(children);
    const own = parts ? parts.filter((part) => !part.gloss).map((part) => part.text).join('').trim() : children;
    const english = parts?.filter((part) => part.gloss).map((part) => stripIsolates(part.text).trim().replace(/^\(|\)$/g, '')).join(' ');
    return (
        <>
            <Text role="label" weight={weight} tone={tone} maxScale={TITLE_MAX_FONT_SCALE}>
                {own}
            </Text>
            {english ? (
                <Text role="caption" tone="muted" dir="ltr" align="start" maxScale={GLOSS_MAX_FONT_SCALE}>
                    {english}
                </Text>
            ) : null}
        </>
    );
}

const markSeen = () => {
    if (inDemo()) useDemoStore.setState({ introSeen: true });
};

function Intro({ onHeight }: DemoIntroProps) {
    const t = useT();
    const { colors, radius, space } = useTheme();
    const { reduced, duration, easing } = useMotion();
    // Large text fills a tall window as a small one would, and the message box needs its room.
    const { height, fontScale } = useWindowDimensions();
    const short = height / Math.min(TITLE_MAX_FONT_SCALE, Math.max(1, fontScale)) < COMPACT_HEIGHT;
    const seen = useDemoStore((s) => s.introSeen);
    const leave = useLeaveDemo();
    const [confirming, setConfirming] = useState(false);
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
                            {/* Never clipped or scrolled, so the whole sentence shows; the words' 2x cap is what bounds the box. */}
                            <View testID="demo-intro-text" style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, paddingTop: short ? 0 : space.sm }}>
                                <Row wrap>
                                    {/* A short window's one line sits beside the link; a narrow one's two need the space themselves. */}
                                    <View style={{ maxWidth: '100%', marginEnd: space.md, paddingVertical: short ? space.sm : 0 }}>
                                        <Words tone="secondary">{t(short ? 'mobileApp.demo.bodyShort' : 'mobileApp.demo.body')}</Words>
                                    </View>
                                    <View style={{ maxWidth: '100%' }}>
                                        <Pressable onPress={() => (useDemoStore.getState().changed ? setConfirming(true) : leave(true))} testID="demo-intro-pair">
                                            <Words weight="semibold" tone="accent">{t('mobileApp.demo.pair')}</Words>
                                        </Pressable>
                                    </View>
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
