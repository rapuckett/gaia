// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Row } from '../layout/layout';
import { Swap } from '../motion/Swap';
import { Text } from '../text/Text';
import { useTheme } from '../theme/ThemeProvider';
import type { Tone } from '../theme/tone';
import { Icon } from './Icon';
import { Pressable } from './Pressable';
import { Spinner } from './Spinner';

export interface ActionButtonProps {
    /** The one word: Send, Queue, Answer or Stop. */
    label: string;
    /** What a screen reader says; defaults to `label`. */
    accessibilityLabel?: string;
    icon: LucideIcon;
    variant?: 'primary' | 'danger';
    busy?: boolean;
    disabled?: boolean;
    /** A narrow screen: a smaller word and tighter padding, so the word never clips. */
    dense?: boolean;
    onPress?: () => void;
    testID?: string;
}

/** The composer's action: an icon and one word in a 44 pt tall rounded rect, as wide as its word needs. The word cross-fades when it changes. */
export function ActionButton({ label, accessibilityLabel, icon, variant = 'primary', busy, disabled, dense, onPress, testID }: ActionButtonProps) {
    const { colors, radius } = useTheme();
    const tone: Tone = variant === 'danger' ? 'danger' : 'onAction';
    return (
        <View style={{ alignSelf: 'flex-start', flexShrink: 0 }}>
            <Pressable
                onPress={busy ? undefined : onPress}
                disabled={disabled}
                accessibilityLabel={accessibilityLabel ?? label}
                aria-busy={!!busy}
                minSize={44}
                shape={{ radius: radius.md, hug: true }}
                testID={testID}
            >
                <View
                    style={{
                        minHeight: 44,
                        paddingHorizontal: dense ? 10 : 14,
                        borderRadius: radius.md,
                        backgroundColor: variant === 'danger' ? colors.dangerDim : colors.actionFill,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}
                >
                    <Swap keyed={label}>
                        <Row gap="xs" justify="center">
                            {busy ? <Spinner size="sm" tone={tone} /> : <Icon icon={icon} size="sm" tone={tone} />}
                            <Text role={dense ? 'caption' : 'ui'} weight="medium" tone={tone} numberOfLines={1} compact glossInline>
                                {label}
                            </Text>
                        </Row>
                    </Swap>
                </View>
            </Pressable>
        </View>
    );
}
