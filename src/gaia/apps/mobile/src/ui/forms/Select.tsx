// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import { View } from 'react-native';
import { Icon } from '../controls/Icon';
import { LockBox, LockReason, useLockable, type Locked } from '../controls/locked';
import { Pressable } from '../controls/Pressable';
import { ChoiceList, type ChoiceOption } from '../feedback/ChoiceList';
import { ChevronDown } from '../icons';
import { Row } from '../layout/layout';
import { Sheet } from '../overlays/Sheet';
import { FirstLine } from '../text/FirstLine';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';

export interface SelectProps {
    label: string;
    /** Keeps the label for screen readers only, for a select whose purpose is plain from context. */
    hideLabel?: boolean;
    value?: string;
    options: ChoiceOption[];
    onChange: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    locked?: Locked;
    testID?: string;
}

export function Select({ label, hideLabel, value, options, onChange, placeholder, disabled, locked, testID }: SelectProps) {
    const lock = useLockable(locked);
    const { colors, radius, space } = useTheme();
    const [open, setOpen] = useState(false);
    const current = options.find((o) => o.value === value);
    const shown = current?.label ?? placeholder ?? '';
    return (
        <View>
            <View style={{ gap: 6 }}>
            {hideLabel ? null : (
                <Text role="label" weight="medium" tone={lock.away ? 'muted' : 'secondary'}>
                    {label}
                </Text>
            )}
            <Pressable
                onPress={() => (lock.held ? lock.press() : setOpen(true))}
                disabled={disabled && !lock.away}
                locked={lock.held}
                dimmed={lock.away ? false : disabled}
                accessibilityHint={lock.held ? locked?.reason : undefined}
                accessibilityLabel={`${label}: ${shown}`}
                aria-expanded={open}
                aria-haspopup="listbox"
                testID={testID}
            >
                <View
                    style={{
                        minHeight: 48,
                        paddingHorizontal: space.md,
                        paddingVertical: space.sm,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.bgInput,
                        justifyContent: 'center',
                    }}
                >
                    <Row gap="sm" align="start">
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text role="body" tone={current && !lock.away ? 'primary' : 'muted'} numberOfLines={2}>
                                {shown}
                            </Text>
                        </View>
                        <LockBox locked={locked}>
                            <FirstLine role="body">
                                <Icon icon={ChevronDown} size="sm" tone="muted" />
                            </FirstLine>
                        </LockBox>
                    </Row>
                </View>
            </Pressable>
            </View>
            <LockReason reason={lock.shown?.reason ?? null} testID={testID ? `${testID}-reason` : undefined} />
            <Sheet open={open} onClose={() => setOpen(false)} title={label}>
                <ChoiceList
                    testID={testID}
                    options={options}
                    value={value}
                    locked={locked}
                    onChange={(v) => {
                        onChange(v);
                        setOpen(false);
                    }}
                />
            </Sheet>
        </View>
    );
}
