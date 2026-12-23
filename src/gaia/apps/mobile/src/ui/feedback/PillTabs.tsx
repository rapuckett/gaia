// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { LucideIcon } from 'lucide-react-native';
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { useDirection } from '@/i18n/useT';
import { Icon } from '../controls/Icon';
import { LockMark, LockReason, useLockReason, type Locked } from '../controls/locked';
import { Pressable } from '../controls/Pressable';
import { Row } from '../layout/layout';
import type { ChatHue } from '../lists/chatIcons';
import { hueColor } from '../lists/ChatIcon';
import { ScrollFade, type ScrollFadeHandle } from '../layout/ScrollFade';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';

export interface PillTab {
    value: string;
    label: string;
    icon?: LucideIcon;
    /** Tints the icon only; the label, fill and border never depend on it. */
    hue?: ChatHue;
    /** A small green dot after the label, e.g. a connected provider. */
    dot?: string;
    disabled?: boolean;
    /** A setting holds it fixed: a lock after the label, announced disabled, and a tap shows `reason` under the tabs for 5 s. */
    locked?: Locked;
    accessibilityLabel?: string;
}

export interface PillTabsProps {
    tabs: PillTab[];
    value: string;
    onChange: (value: string) => void;
    accessibilityLabel?: string;
    testID?: string;
}

/** The desktop's `.provider-tabs` as one scrolling row: the active pill accent-tinted and kept in view, a fade while more is hidden. */
export function PillTabs({ tabs, value, onChange, accessibilityLabel, testID }: PillTabsProps) {
    const { colors, radius, space } = useTheme();
    const dir = useDirection();
    const lock = useLockReason(tabs.some((tab) => tab.locked));
    const scroller = useRef<ScrollFadeHandle>(null);
    const xs = useRef<Record<string, number>>({});
    const reveal = () => {
        const x = xs.current[value];
        if (x !== undefined && dir === 'ltr') scroller.current?.scrollTo({ x: Math.max(0, x - space.sm), animated: true });
    };
    useEffect(reveal, [value]); // eslint-disable-line react-hooks/exhaustive-deps
    const strip = (
        <ScrollFade
            ref={scroller}
            showsHorizontalScrollIndicator={false}
            testID={testID}
            accessibilityRole="radiogroup"
            accessibilityLabel={accessibilityLabel}
            contentContainerStyle={{ gap: space.sm }}
            onContentSizeChange={reveal}
        >
            {tabs.map((tab) => {
                const on = tab.value === value;
                return (
                    <View key={tab.value} onLayout={(e) => { xs.current[tab.value] = e.nativeEvent.layout.x; if (on) reveal(); }}>
                    <Pressable
                        onPress={() => (tab.locked && !on ? lock.show(tab.value, tab.locked.reason) : onChange(tab.value))}
                        disabled={tab.disabled && !on && !tab.locked}
                        locked={!!tab.locked && !on}
                        accessibilityHint={tab.locked && !on ? tab.locked.reason : undefined}
                        accessibilityRole="radio"
                        accessibilityLabel={tab.accessibilityLabel ?? tab.label}
                        aria-checked={on}
                        minSize={44}
                        testID={testID ? `${testID}-${tab.value}` : undefined}
                    >
                        <View
                            style={{
                                minHeight: 36,
                                paddingHorizontal: space.md,
                                justifyContent: 'center',
                                borderRadius: radius.full,
                                borderWidth: 1,
                                borderColor: on ? colors.accentLight : colors.borderLight,
                                backgroundColor: on ? colors.accentDim : 'transparent',
                                opacity: (tab.disabled || tab.locked) && !on ? 0.6 : 1,
                            }}
                        >
                            <Row gap="xs">
                                {tab.icon ? <Icon icon={tab.icon} size="sm" tone="secondary" color={tab.hue ? hueColor(colors, tab.hue) : undefined} /> : null}
                                <View style={{ flexShrink: 1 }}>
                                    <Text role="label" tone={on ? 'primary' : 'secondary'} numberOfLines={1} compact>
                                        {tab.label}
                                    </Text>
                                </View>
                                {tab.locked && !on ? <LockMark /> : null}
                                {tab.dot ? (
                                    <View
                                        accessibilityLabel={tab.dot}
                                        style={{ width: 7, height: 7, borderRadius: radius.full, backgroundColor: colors.accentGreen }}
                                    />
                                ) : null}
                            </Row>
                        </View>
                    </Pressable>
                    </View>
                );
            })}
        </ScrollFade>
    );
    // The tapped tab may be freed while another stays locked.
    const stillLocked = tabs.some((tab) => tab.value === lock.shown?.key && tab.locked && tab.value !== value);
    // One tree, locked or not: lifting the lock keeps the strip mounted and lets the reason animate out.
    return (
        <View>
            {strip}
            <LockReason reason={stillLocked && lock.shown ? lock.shown.reason : null} testID={testID ? `${testID}-reason` : undefined} />
        </View>
    );
}
