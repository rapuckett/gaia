// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { glossParts } from '@webui/i18n/registry';
import { Row } from '../layout/layout';
import { Text } from '../text/Text';
import { useLargeText } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import type { Tone } from '../theme/tone';
import { Icon } from './Icon';
import { LockBox, LockReason, useLockable, type Locked } from './locked';
import { Pressable } from './Pressable';

export interface SmallButtonProps {
    label: string;
    /** Spoken label when the visible one is shortened; defaults to `label`. */
    accessibilityLabel?: string;
    icon?: LucideIcon;
    /** `danger` is the desktop's tan outlined button; `accent` is its filled "New" button; `plain` is `.btn-secondary` and `primary` is `.btn-primary`. */
    variant?: 'default' | 'danger' | 'accent' | 'plain' | 'primary';
    disabled?: boolean;
    locked?: Locked;
    onPress: () => void;
    testID?: string;
}

/** The desktop's compact action button (`.btn-sm`): a small bordered button inside a 44 pt touch target. */
export function SmallButton({ label, accessibilityLabel, icon, variant = 'default', disabled, locked, onPress, testID }: SmallButtonProps) {
    const lock = useLockable(locked);
    const { colors, radius, space } = useTheme();
    const largeText = useLargeText();
    const accent = variant === 'accent' || variant === 'plain' || variant === 'primary';
    const tone: Tone = variant === 'default' || variant === 'plain' ? 'primary' : variant === 'primary' ? 'onAction' : 'accent';
    return (
        // Never wider than its row: a long label wraps inside the button instead of running off the screen.
        <View style={{ maxWidth: '100%' }}>
            <LockBox locked={locked}>
            <Pressable
                onPress={lock.held ? () => lock.press() : onPress}
                disabled={disabled && !lock.away}
                locked={lock.held}
                dimmed={lock.away ? false : disabled || lock.held}
                accessibilityHint={lock.held ? locked?.reason : undefined}
                accessibilityLabel={accessibilityLabel ?? label}
                minSize={44}
                shape={{ radius: accent ? radius.md : radius.sm, hug: true }}
                testID={testID}
            >
                <View
                    style={{
                        alignSelf: 'flex-start',
                        paddingHorizontal: accent ? space.lg : space.md,
                        paddingVertical: accent ? space.sm + 2 : space.xs + 2,
                        borderRadius: accent ? radius.md : radius.sm,
                        borderWidth: accent ? 0 : 1,
                        borderColor: variant === 'danger' ? colors.accent : colors.border,
                        backgroundColor: variant === 'accent' ? colors.accentDim : variant === 'primary' ? colors.actionFill : colors.bgTertiary,
                    }}
                >
                    <Row gap="xs" justify="center">
                        {icon ? <Icon icon={icon} size="sm" tone={tone} /> : null}
                        <Text role={accent ? 'ui' : 'caption'} weight={accent ? 'semibold' : 'medium'} tone={tone} numberOfLines={largeText ? undefined : glossParts(label) ? 2 : 1} compact glossInline>
                            {label}
                        </Text>
                    </Row>
                </View>
            </Pressable>
            </LockBox>
            <LockReason reason={lock.shown?.reason ?? null} testID={testID ? `${testID}-reason` : undefined} />
        </View>
    );
}
