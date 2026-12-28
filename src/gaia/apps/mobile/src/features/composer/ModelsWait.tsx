// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { askAgainUnanswered } from '@/data/askAgain';
import { useT } from '@/i18n/useT';
import { FirstLine, Row, SmallButton, Spinner, Stack, Swap, Text } from '@/ui';

/** How long a PC that can be reached gets to list its models before the sheet says so. */
export const LIST_WAIT_MS = 15_000;

/** A list the PC hasn't answered yet: loading, then after `LIST_WAIT_MS` that it is slow, with Try again. */
export function ModelsWait({ open }: { open: boolean }) {
    const t = useT();
    const queryClient = useQueryClient();
    const [slow, setSlow] = useState(false);
    const [round, setRound] = useState(0);
    useEffect(() => {
        if (!open) return undefined;
        const timer = setTimeout(() => setSlow(true), LIST_WAIT_MS);
        return () => {
            clearTimeout(timer);
            setSlow(false);
        };
    }, [open, round]);
    return (
        <Swap keyed={slow}>
            {slow ? (
                <Stack gap="xs" align="start" testID="models-slow">
                    <Text role="caption" tone="warning">
                        {t('mobileApp.models.pcSlow')}
                    </Text>
                    <SmallButton
                        label={t('msg.tryAgain')}
                        onPress={() => {
                            setRound((n) => n + 1);
                            void askAgainUnanswered(queryClient);
                        }}
                        testID="models-try-again"
                    />
                </Stack>
            ) : (
                <Row align="start" gap="sm">
                    <FirstLine role="caption">
                        <Spinner size="sm" />
                    </FirstLine>
                    <Text role="caption" tone="secondary">
                        {t('modelMenu.loading')}
                    </Text>
                </Row>
            )}
        </Swap>
    );
}
