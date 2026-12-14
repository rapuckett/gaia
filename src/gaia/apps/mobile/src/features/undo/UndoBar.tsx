// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { describeHttpFailure, useT } from '@/i18n/useT';
import { Button, Notice, Presence, Row, Stack, Text, useTheme } from '@/ui';

import type { Undo } from './useUndo';

export interface UndoBarProps<T> {
    undo: Undo<T>;
    /** The Notice text for a failed removal; the chat wording by default. */
    failureKey?: 'mobileApp.undo.deleteFailed' | 'mobileApp.undo.removeFailed';
    testID?: string;
}

/** The bar for a held removal: its message and a real Undo button, announced when it appears. A failed removal shows as a Notice with Try again. */
export function UndoBar<T>({ undo, failureKey = 'mobileApp.undo.deleteFailed', testID = 'undo-bar' }: UndoBarProps<T>) {
    const t = useT();
    const { colors, radius, space } = useTheme();
    const { message, failure } = undo;
    useEffect(() => {
        if (message) AccessibilityInfo.announceForAccessibility(message);
    }, [message]);
    const reason = failure ? describeHttpFailure(failure.error, t) : null;
    return (
        <View accessibilityLiveRegion={Platform.OS === 'android' ? 'polite' : undefined}>
            <Presence show={message !== null} kind="slideUp">
                <View
                    testID={testID}
                    style={{
                        backgroundColor: colors.bgCard,
                        borderColor: colors.border,
                        borderWidth: 1,
                        borderRadius: radius.md,
                        paddingStart: space.md,
                        paddingEnd: space.xs,
                        paddingVertical: space.xs,
                        marginHorizontal: space.md,
                        marginVertical: space.xs,
                    }}
                >
                    <Row gap="sm" justify="between">
                        <Stack flex={1}>
                            <Text role="label">{message ?? ''}</Text>
                        </Stack>
                        <Button label={t.bare('mobileApp.undo.action')} variant="secondary" size="sm" onPress={undo.undo} testID={`${testID}-undo`} />
                    </Row>
                </View>
            </Presence>
            <Presence show={failure !== null} kind="slideUp">
                <Stack paddingX="md" paddingY="xs">
                    <Notice
                        tone="danger"
                        message={reason ? t(failureKey, { reason: reason.text }) : ''}
                        detail={reason?.detail}
                        action={{ label: t.bare('msg.tryAgain'), onPress: undo.retry }}
                        onDismiss={undo.dismissFailure}
                        testID={`${testID}-failure`}
                    />
                </Stack>
            </Presence>
        </View>
    );
}
