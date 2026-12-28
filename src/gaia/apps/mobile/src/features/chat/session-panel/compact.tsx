// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { FirstLine, Icon, Pressable, Row, Stack, Text, useTheme } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';
import type { LucideIcon } from '@/ui/icons';

/** The panel's one-line rows are this tall. */
export const COMPACT_ROW = 32;

interface CompactRowProps {
    icon: LucideIcon;
    /** What the row says, as the screen reader reads it when the row holds no control, e.g. "Runs on: Your PC". */
    accessibilityLabel?: string;
    /** The row holds controls, so each is its own stop and the row is not read as one. */
    interactive?: boolean;
    children: ReactNode;
    /** Sits at the end of the line: a quiet value or a control. */
    end?: ReactNode;
    /** At large text sizes `end` goes under the text, which would otherwise be squeezed to a letter a line. */
    stackEnd?: boolean;
    /** Anything that needs the full width: a warning, a confirmation, an error. */
    below?: ReactNode;
    testID?: string;
}

/** One line in the desktop panel's style: icon, text, and a value or control at the end. */
export function CompactRow({ icon, accessibilityLabel, interactive, children, end, stackEnd, below, testID }: CompactRowProps) {
    const largeText = useLargeText();
    const under = stackEnd && largeText;
    const mark = <Icon icon={icon} size="sm" tone="muted" />;
    const line = (
        <Row gap="md" align={largeText ? 'start' : 'center'}>
            {largeText ? <FirstLine role="label">{mark}</FirstLine> : mark}
            <Stack flex={1}>
                {children}
                {under ? end : null}
            </Stack>
            {under ? null : end}
        </Row>
    );
    return (
        <Stack testID={testID}>
            <Stack minHeight={COMPACT_ROW} justify="center" accessible={!interactive && !!accessibilityLabel} accessibilityLabel={interactive ? undefined : accessibilityLabel}>
                {line}
            </Stack>
            {below}
        </Stack>
    );
}

/** A row's label, in the panel's small muted text. */
export function RowText({ children, tone = 'secondary', accessibilityLabel, maxScale }: { children: ReactNode; tone?: 'secondary' | 'muted'; accessibilityLabel?: string; maxScale?: number }) {
    return (
        <Text role="label" tone={tone} numberOfLines={1} accessibilityLabel={accessibilityLabel} maxScale={maxScale}>
            {children}
        </Text>
    );
}

interface MiniSwitchProps {
    value: boolean;
    onValueChange: (value: boolean) => void;
    label: string;
    disabled?: boolean;
    testID?: string;
}

const TRACK_W = 34;
const TRACK_H = 20;
const KNOB = 14;
const INSET = (TRACK_H - KNOB) / 2;

/** The desktop panel's small switch; the touch target stays 44 pt through hit slop. */
export function MiniSwitch({ value, onValueChange, label, disabled, testID }: MiniSwitchProps) {
    const { colors, radius } = useTheme();
    return (
        <Pressable
            onPress={() => onValueChange(!value)}
            disabled={disabled}
            accessibilityRole="switch"
            accessibilityLabel={label}
            aria-checked={value}
            inline
            hugHeight
            minSize={44}
            testID={testID}
        >
            <View
                style={{
                    width: TRACK_W,
                    height: TRACK_H,
                    borderRadius: radius.full,
                    backgroundColor: value ? colors.accentSolid : colors.border,
                    justifyContent: 'center',
                    alignItems: value ? 'flex-end' : 'flex-start',
                    paddingHorizontal: INSET,
                }}
            >
                <View style={{ width: KNOB, height: KNOB, borderRadius: radius.full, backgroundColor: colors.switchKnob }} />
            </View>
        </Pressable>
    );
}

interface InlineSegmentProps {
    options: { value: string; label: string; accessibilityLabel: string }[];
    value: string;
    onChange: (value: string) => void;
    accessibilityLabel: string;
    /** Sits on its own line: may take the whole width, and an option with no room beside the others takes the next row. */
    fill?: boolean;
    testID?: string;
}

// The track is taller than its one row and padding only when it wrapped. Wrapped rows are 44 pt, so one row again measures 48.
const tallerThanOneRow = (height: number, rows: boolean) => height > (rows ? 60 : 36);

/** The desktop's small two-way pill (Ask | Full access), sized to its words. */
export function InlineSegment({ options, value, onChange, accessibilityLabel, fill, testID }: InlineSegmentProps) {
    const { colors, radius } = useTheme();
    // A pill's round ends would swallow the corners of a second row.
    const [rows, setRows] = useState(false);
    return (
        <View
            accessibilityRole="radiogroup"
            accessibilityLabel={accessibilityLabel}
            testID={testID}
            onLayout={fill ? (e) => setRows(tallerThanOneRow(e.nativeEvent.layout.height, rows)) : undefined}
            style={{ flexDirection: 'row', direction: 'ltr', padding: 2, borderRadius: rows ? radius.lg : radius.full, backgroundColor: colors.bgActive, ...(fill ? { flexWrap: 'wrap', alignSelf: 'flex-start', maxWidth: '100%' } : null) }}
        >
            {options.map((o) => {
                const on = o.value === value;
                const option = (
                    <Pressable
                        key={o.value}
                        onPress={() => onChange(o.value)}
                        accessibilityRole="radio"
                        accessibilityLabel={o.accessibilityLabel}
                        aria-checked={on}
                        inline
                        hugHeight
                        minSize={44}
                    >
                        <View
                            style={{
                                paddingHorizontal: 10,
                                // Stacked rows need their own 44 pt, or each one's target covers its neighbor.
                                minHeight: rows ? 44 : 24,
                                justifyContent: 'center',
                                borderRadius: radius.full,
                                backgroundColor: on ? colors.bgCard : 'transparent',
                                borderWidth: on ? 1 : 0,
                                borderColor: colors.border,
                            }}
                        >
                            <Text role="caption" weight={on ? 'semibold' : 'medium'} tone={on ? 'primary' : 'secondary'} numberOfLines={1} compact>
                                {o.label}
                            </Text>
                        </View>
                    </Pressable>
                );
                return fill ? (
                    <View key={o.value} style={{ flexShrink: 1, minWidth: 0 }}>
                        {option}
                    </View>
                ) : (
                    option
                );
            })}
        </View>
    );
}
