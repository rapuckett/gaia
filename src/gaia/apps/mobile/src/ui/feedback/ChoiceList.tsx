// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ComponentRef, ReactNode, Ref } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { holds, LockBox, LockMark, LockReason, useLockable, type Locked } from '../controls/locked';
import { Pressable } from '../controls/Pressable';
import { Check } from '../icons';
import { Spinner } from '../controls/Spinner';
import { Row } from '../layout/layout';
import { FirstLine } from '../text/FirstLine';
import { a11yVisibility, TITLE_MAX_FONT_SCALE } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';

export interface ChoiceOption {
    value: string;
    label: string;
    description?: string;
    /** Drawn in place of `description`, which a screen reader still hears: a file's name and folder. */
    drawn?: ReactNode;
    /** Shown but not choosable: muted, announced as disabled, and a tap does nothing. */
    disabled?: boolean;
    /** Why it is disabled; takes the place of `description` as the muted second line. */
    reason?: string;
    /** A line under the description, which stays: a warning (why the row is disabled, with the real numbers) or a success (its state). */
    note?: { text: string; tone: 'warning' | 'success' };
    /** A setting holds it fixed: a lock after the label, announced disabled, and a tap shows `reason` under the row for 5 s without choosing it. */
    locked?: Locked;
    /** Its choice is being applied: a spinner after the label, and the row is announced busy. */
    busy?: boolean;
    /** A control of its own beside the row, outside the row's tap target so a screen reader reaches it separately. */
    accessory?: ReactNode;
    /** Read after the label by a screen reader, never shown. */
    accessibilityHint?: string;
}

type Single = { multiple?: false; value?: string; onChange: (value: string) => void };
type Multiple = { multiple: true; value: string[]; onChange: (value: string[]) => void };
export type ChoiceListProps = { options: ChoiceOption[]; /** Holds every row at once. */ locked?: Locked; accessibilityLabel?: string; testID?: string; /** The first row's view, for moving screen-reader focus to it. */ firstRef?: Ref<ComponentRef<typeof View>> } & (Single | Multiple);

// Radio rows pick one; checkbox rows pick several. The mark's shape differs, not just its color.
export function ChoiceList(props: ChoiceListProps) {
    const { colors, radius, space } = useTheme();
    const { fontScale } = useWindowDimensions();
    // The mark grows with its label, and stops where the label does.
    const scale = Math.min(Math.max(fontScale, 1), TITLE_MAX_FONT_SCALE);
    const { options, multiple } = props;
    const lockOf = (o: ChoiceOption) => (holds(props.locked) ? props.locked : (o.locked ?? props.locked));
    const lock = useLockable(options.map(lockOf).find(holds) ?? props.locked);
    const picked = (v: string) => (props.multiple ? props.value.includes(v) : props.value === v);
    const toggle = (v: string) => {
        const option = options.find((o) => o.value === v);
        const held = option && lockOf(option);
        if (holds(held)) return lock.press(v, held?.reason);
        if (option?.disabled) return;
        if (props.multiple) props.onChange(props.value.includes(v) ? props.value.filter((x) => x !== v) : [...props.value, v]);
        else props.onChange(v);
    };
    return (
        <View testID={props.testID} accessibilityLabel={props.accessibilityLabel} accessibilityRole={multiple ? undefined : 'radiogroup'} style={{ gap: space.xs }}>
            {options.map((o, index) => {
                const on = picked(o.value);
                const rowLock = lockOf(o);
                const held = holds(rowLock);
                const away = held && rowLock?.away === true;
                const off = !!o.disabled && !away;
                const second = off && o.reason ? o.reason : o.description;
                const spoken = [second, o.note?.text].filter(Boolean).join(' ');
                const row = (
                    <Pressable
                        ref={index === 0 ? props.firstRef : undefined}
                        testID={props.testID ? `${props.testID}-option-${o.value}` : undefined}
                        onPress={() => toggle(o.value)}
                        accessibilityRole={multiple ? 'checkbox' : 'radio'}
                        accessibilityLabel={spoken ? `${o.label}. ${spoken}` : o.label}
                        accessibilityHint={held ? rowLock?.reason : o.accessibilityHint}
                        disabled={off}
                        locked={held}
                        dimmed={false}
                        aria-checked={on}
                        aria-busy={o.busy}
                    >
                        <Row gap="md" align="start">
                            <LockBox locked={rowLock}>
                            <FirstLine role="ui" inset={space.sm} maxScale={TITLE_MAX_FONT_SCALE}>
                                <View
                                    style={{
                                        width: 22 * scale,
                                        height: 22 * scale,
                                        borderWidth: 2 * scale,
                                        borderRadius: multiple ? radius.sm * scale : radius.full,
                                        borderColor: on ? colors.accentSolid : colors.border,
                                        opacity: off || (held && !away) ? 0.4 : 1,
                                        backgroundColor: on && multiple ? colors.accentSolid : 'transparent',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}
                                >
                                    {on && multiple ? <Check size={16 * scale} color={colors.textInverse} {...a11yVisibility({ accessible: false, importantForAccessibility: 'no-hide-descendants' })} /> : null}
                                    {on && !multiple ? <View style={{ width: 10 * scale, height: 10 * scale, borderRadius: 5 * scale, backgroundColor: colors.accentSolid }} /> : null}
                                </View>
                            </FirstLine>
                            </LockBox>
                            <View style={{ flex: 1, minWidth: 0, paddingVertical: space.sm }}>
                                {o.busy ? (
                                    <Row gap="sm">
                                        <View testID={props.testID ? `${props.testID}-option-${o.value}-label` : undefined} style={{ flexShrink: 1, minWidth: 0 }}>
                                            <Text role="ui" maxScale={TITLE_MAX_FONT_SCALE} tone={off || away ? 'muted' : undefined} weight={on ? 'semibold' : 'regular'}>
                                                {o.label}
                                            </Text>
                                        </View>
                                        <Spinner size="sm" />
                                    </Row>
                                ) : held && !away ? (
                                    <Row gap="sm">
                                        <View style={{ flexShrink: 1, minWidth: 0 }}>
                                            <Text role="ui" maxScale={TITLE_MAX_FONT_SCALE} tone="muted" weight={on ? 'semibold' : 'regular'}>
                                                {o.label}
                                            </Text>
                                        </View>
                                        <LockMark />
                                    </Row>
                                ) : (
                                    <Text role="ui" maxScale={TITLE_MAX_FONT_SCALE} tone={off || away ? 'muted' : undefined} weight={on ? 'semibold' : 'regular'}>
                                        {o.label}
                                    </Text>
                                )}
                                {second === o.description && o.drawn ? (
                                    o.drawn
                                ) : second ? (
                                    <Text role="caption" tone="muted">
                                        {second}
                                    </Text>
                                ) : null}
                                {o.note ? (
                                    <Text role="caption" tone={o.note.tone} testID={props.testID ? `${props.testID}-option-${o.value}-note` : undefined}>
                                        {o.note.text}
                                    </Text>
                                ) : null}
                            </View>
                        </Row>
                    </Pressable>
                );
                return (
                    <View key={o.value}>
                        {o.accessory ? (
                            <Row gap="sm" stack>
                                <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>{row}</View>
                                {o.accessory}
                            </Row>
                        ) : (
                            row
                        )}
                        <LockReason
                            reason={held && lock.shown?.key === o.value ? lock.shown.reason : null}
                            testID={props.testID ? `${props.testID}-option-${o.value}-reason` : undefined}
                        />
                    </View>
                );
            })}
        </View>
    );
}
