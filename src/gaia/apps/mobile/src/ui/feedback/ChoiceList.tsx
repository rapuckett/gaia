// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ComponentRef, ReactNode, Ref } from 'react';
import { View } from 'react-native';
import { Icon } from '../controls/Icon';
import { LockMark, LockReason, useLockReason, type Locked } from '../controls/locked';
import { Pressable } from '../controls/Pressable';
import { Check } from '../icons';
import { Spinner } from '../controls/Spinner';
import { Badge, type BadgeTone } from '../lists/Badge';
import { FactList, type Fact } from '../lists/FactList';
import { Row } from '../layout/layout';
import { FirstLine } from '../text/FirstLine';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';

export interface ChoiceOption {
    value: string;
    label: string;
    description?: string;
    /** A status tag after the label, read after it by a screen reader. */
    tag?: { label: string; tone: BadgeTone };
    /** Short facts as bullets under the description, each read after it. */
    facts?: readonly Fact[];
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
export type ChoiceListProps = { options: ChoiceOption[]; accessibilityLabel?: string; testID?: string; /** The first row's view, for moving screen-reader focus to it. */ firstRef?: Ref<ComponentRef<typeof View>> } & (Single | Multiple);

// Radio rows pick one; checkbox rows pick several. The mark's shape differs, not just its color.
export function ChoiceList(props: ChoiceListProps) {
    const { colors, radius, space } = useTheme();
    const { options, multiple } = props;
    const lock = useLockReason(options.some((o) => o.locked));
    const picked = (v: string) => (props.multiple ? props.value.includes(v) : props.value === v);
    const toggle = (v: string) => {
        const option = options.find((o) => o.value === v);
        if (option?.locked) return lock.show(v, option.locked.reason);
        if (option?.disabled) return;
        if (props.multiple) props.onChange(props.value.includes(v) ? props.value.filter((x) => x !== v) : [...props.value, v]);
        else props.onChange(v);
    };
    return (
        <View testID={props.testID} accessibilityLabel={props.accessibilityLabel} accessibilityRole={multiple ? undefined : 'radiogroup'} style={{ gap: space.xs }}>
            {options.map((o, index) => {
                const on = picked(o.value);
                const off = !!o.disabled;
                const held = !!o.locked;
                const second = off && o.reason ? o.reason : o.description;
                const spoken = [o.tag?.label, second, ...(o.facts ?? []).map((f) => `${f.label} ${f.value}`), o.note?.text].filter(Boolean).join(' ');
                const row = (
                    <Pressable
                        ref={index === 0 ? props.firstRef : undefined}
                        testID={props.testID ? `${props.testID}-option-${o.value}` : undefined}
                        onPress={() => toggle(o.value)}
                        accessibilityRole={multiple ? 'checkbox' : 'radio'}
                        accessibilityLabel={spoken ? `${o.label}. ${spoken}` : o.label}
                        accessibilityHint={o.locked ? o.locked.reason : o.accessibilityHint}
                        disabled={off}
                        locked={held}
                        dimmed={false}
                        aria-checked={on}
                        aria-busy={o.busy}
                    >
                        <Row gap="md" align="start">
                            <FirstLine role="ui" inset={space.sm}>
                                <View
                                    style={{
                                        width: 22,
                                        height: 22,
                                        borderWidth: 2,
                                        borderRadius: multiple ? radius.sm : radius.full,
                                        borderColor: on ? colors.accentSolid : colors.border,
                                        opacity: off || held ? 0.4 : 1,
                                        backgroundColor: on && multiple ? colors.accentSolid : 'transparent',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}
                                >
                                    {on && multiple ? <Icon icon={Check} size="sm" tone="inverse" /> : null}
                                    {on && !multiple ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accentSolid }} /> : null}
                                </View>
                            </FirstLine>
                            <View style={{ flex: 1, minWidth: 0, paddingVertical: space.sm }}>
                                {o.busy ? (
                                    <Row gap="sm">
                                        <View testID={props.testID ? `${props.testID}-option-${o.value}-label` : undefined} style={{ flexShrink: 1, minWidth: 0 }}>
                                            <Text role="ui" tone={off ? 'muted' : undefined} weight={on ? 'semibold' : 'regular'}>
                                                {o.label}
                                            </Text>
                                        </View>
                                        <Spinner size="sm" />
                                    </Row>
                                ) : held ? (
                                    <Row gap="sm">
                                        <View style={{ flexShrink: 1, minWidth: 0 }}>
                                            <Text role="ui" tone="muted" weight={on ? 'semibold' : 'regular'}>
                                                {o.label}
                                            </Text>
                                        </View>
                                        <LockMark />
                                    </Row>
                                ) : o.tag ? (
                                    <Row gap="xs" align="center" wrap>
                                        <Text role="ui" tone={off ? 'muted' : undefined} weight={on ? 'semibold' : 'regular'}>
                                            {o.label}
                                        </Text>
                                        <Badge label={o.tag.label} tone={o.tag.tone} />
                                    </Row>
                                ) : (
                                    <Text role="ui" tone={off ? 'muted' : undefined} weight={on ? 'semibold' : 'regular'}>
                                        {o.label}
                                    </Text>
                                )}
                                {second ? (
                                    <Text role="caption" tone="muted">
                                        {second}
                                    </Text>
                                ) : null}
                                {o.facts ? <FactList facts={o.facts} spaced={!!second} silent testID={props.testID ? `${props.testID}-option-${o.value}-facts` : undefined} /> : null}
                                {o.note ? (
                                    <Text role="caption" tone={o.note.tone} testID={props.testID ? `${props.testID}-option-${o.value}-note` : undefined}>
                                        {o.note.text}
                                    </Text>
                                ) : null}
                            </View>
                        </Row>
                    </Pressable>
                );
                // One tree, locked or not: lifting the lock keeps the row mounted and lets the reason animate out.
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
