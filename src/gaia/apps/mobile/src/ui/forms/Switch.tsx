// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { glossParts, stripIsolates } from '@webui/i18n/registry';
import { useDirection } from '@/i18n/useT';
import { physicalAlign } from '../text/direction';
import { LockBox, LockMark, LockReason, useLockable, type Locked } from '../controls/locked';
import { Pressable } from '../controls/Pressable';
import { Row } from '../layout/layout';
import { FirstLine } from '../text/FirstLine';
import { useLargeText } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';
import { motion } from '../tokens/generated';

export interface SwitchProps {
    value: boolean;
    onValueChange: (value: boolean) => void;
    label: string;
    description?: string;
    disabled?: boolean;
    /** Put the description under the title-and-switch row, full width. */
    descriptionBelow?: boolean;
    /** Read by screen readers after the label; for a switch that can't be changed here, why. */
    accessibilityHint?: string;
    /** With `disabled`: dims only the switch, so its title and description stay readable. */
    dimSwitchOnly?: boolean;
    /** A setting holds it fixed: a lock on the first line, announced disabled, and a tap shows `reason` for 5 s without calling `onValueChange`. */
    locked?: Locked;
    testID?: string;
}

const TRACK_W = 48;
const TRACK_H = 28;
const KNOB = 20;
const INSET = (TRACK_H - KNOB) / 2;
const TRAVEL = TRACK_W - KNOB - INSET * 2;
/** The width of `LockMark`, a small icon. */
const LOCK_MARK = 16;
// Where no layout event comes, the row shows anyway after this.
const REVEAL_WAIT_MS = 500;

/** Unseen, one word to a line, so its width is the text's longest word. */
function WordRuler({ text, role, onWidth, testID }: { text: string; role: 'ui' | 'caption'; onWidth: (width: number) => void; testID: string }) {
    const parts = glossParts(text) ?? [{ text, gloss: false }];
    return (
        <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={{ position: 'absolute', start: 0, end: 0, opacity: 0, overflow: 'hidden', alignItems: 'flex-start' }}>
            <View testID={testID} onLayout={(e) => onWidth(e.nativeEvent.layout.width)}>
                {parts.map((part, i) => (
                    <Text key={i} role={part.gloss ? 'caption' : role} weight={role === 'ui' && !part.gloss ? 'medium' : undefined}>
                        {stripIsolates(part.text).trim().split(/\s+/).join('\n')}
                    </Text>
                ))}
            </View>
        </View>
    );
}
// The whole row is the touch target; the knob slides toward the end edge when on.
export function Switch({ value, onValueChange, label, description, disabled, descriptionBelow, accessibilityHint, dimSwitchOnly, locked, testID }: SwitchProps) {
    const lock = useLockable(locked);
    const { colors, radius, space } = useTheme();
    const rtl = useDirection() === 'rtl';
    const restSide = physicalAlign(rtl);
    const reduced = useReducedMotion();
    const largeText = useLargeText();
    // At large text the switch goes under a label with a word too long to share the line with it; the description then follows the switch, and moves there on its own for such a word of its own.
    const [rowWidth, setRowWidth] = useState(0);
    const [wordWidth, setWordWidth] = useState(0);
    const trailing = TRACK_W + space.md + (lock.mark ? LOCK_MARK + space.md : 0);
    const [describedWidth, setDescribedWidth] = useState(0);
    const tooWide = (width: number) => largeText && rowWidth > 0 && width > rowWidth - trailing + 0.5;
    const under = tooWide(wordWidth);
    const below = !!descriptionBelow || under || tooWide(describedWidth);
    // The row stays unseen until it knows where the switch goes, so it never moves under the label in view; later changes may move it.
    const measured = rowWidth > 0 && wordWidth > 0 && (!description || !!descriptionBelow || describedWidth > 0);
    const [revealed, setRevealed] = useState(false);
    if ((measured || !largeText) && !revealed) setRevealed(true);
    const waiting = largeText && !revealed && !measured;
    useEffect(() => {
        if (!waiting) return;
        const timer = setTimeout(() => setRevealed(true), REVEAL_WAIT_MS);
        return () => clearTimeout(timer);
    }, [waiting]);
    const progress = useSharedValue(value ? 1 : 0);

    useEffect(() => {
        const to = value ? 1 : 0;
        progress.value = reduced ? to : withTiming(to, { duration: motion.duration.Fast });
    }, [value, reduced, progress]);

    const knobStyle = useAnimatedStyle(() => {
        const x = progress.value * TRAVEL;
        return { transform: [{ translateX: rtl ? -x : x }] };
    });

    // One tree, locked or not: lifting the lock keeps the control mounted and lets the reason animate out.
    const row = (
        <Pressable
            onPress={() => (lock.held ? lock.press() : onValueChange(!value))}
            disabled={disabled && !lock.away}
            locked={lock.held}
            dimmed={dimSwitchOnly || lock.away ? false : disabled || lock.held}
            accessibilityHint={lock.held ? locked?.reason : accessibilityHint}
            accessibilityRole="switch"
            accessibilityLabel={description ? `${label}. ${description}` : label}
            aria-checked={value}
            testID={testID}
        >
            <View testID="switch-row" onLayout={largeText ? (e) => setRowWidth(e.nativeEvent.layout.width) : undefined}>
                <Row gap="md" align="start" wrap={under}>
                    <View style={{ ...(under ? { width: '100%' } : { flex: 1 }), minWidth: 0, paddingVertical: space.sm }}>
                        <Text role="ui" weight="medium" tone={lock.away ? 'muted' : undefined}>
                            {label}
                        </Text>
                        {description && !below ? (
                            <Text role="caption" tone="muted">
                                {description}
                            </Text>
                        ) : null}
                    </View>
                    {lock.mark ? (
                        <FirstLine role="ui" inset={space.sm}>
                            <LockMark />
                        </FirstLine>
                    ) : null}
                    <LockBox locked={locked}>
                        <FirstLine role="ui" inset={space.sm} markHeight={TRACK_H}>
                            <View
                                style={{
                                    width: TRACK_W,
                                    height: TRACK_H,
                                    borderRadius: radius.full,
                                    backgroundColor: value ? colors.accentSolid : colors.borderControl,
                                    opacity: dimSwitchOnly && disabled && !lock.away ? 0.45 : 1,
                                }}
                            >
                                <Animated.View
                                    style={[
                                        { position: 'absolute', top: INSET, [restSide]: INSET, width: KNOB, height: KNOB, borderRadius: radius.full, backgroundColor: colors.switchKnob,
                                            shadowColor: '#000',
                                            shadowOpacity: 0.2,
                                            shadowRadius: 1,
                                            shadowOffset: { width: 0, height: 1 },
                                            elevation: 1,
                                        },
                                        knobStyle,
                                    ]}
                                />
                            </View>
                        </FirstLine>
                    </LockBox>
                </Row>
            </View>
            {largeText ? <WordRuler text={label} role="ui" onWidth={setWordWidth} testID="switch-word-ruler" /> : null}
            {largeText && description && !descriptionBelow ? <WordRuler text={description} role="caption" onWidth={setDescribedWidth} testID="switch-description-ruler" /> : null}
            {description && below ? (
                <Text role="caption" tone="muted">
                    {description}
                </Text>
            ) : null}
        </Pressable>
    );
    return (
        <View testID="switch-field" style={waiting ? { opacity: 0 } : undefined}>
            {row}
            <LockReason reason={lock.shown?.reason ?? null} testID={testID ? `${testID}-reason` : undefined} />
        </View>
    );
}
