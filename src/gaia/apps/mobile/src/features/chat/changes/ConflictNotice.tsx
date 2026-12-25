// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { isolate } from '@webui/i18n/registry';
import { documentName } from '@webui/utils/documentPath.core';
import { middleTruncate } from '@webui/utils/format';
import { visibleName } from '@webui/utils/permissionPrompts.core';

import { useT } from '@/i18n/useT';
import { Button, Disclosure, Notice, Row, Stack, Text } from '@/ui';

interface ConflictNoticeProps {
    message: string;
    /** The files the PC named; without a list, its sentence is shown instead. */
    files?: string[];
    detail?: string;
    onKeep: () => void;
    /** Prefixes the testIDs: `-message`, `-keep`, `-details-toggle`, `-details-text`. */
    testID: string;
}

/** An undo stopped by later changes: what happened, "Keep them", and the PC's account behind "Details". */
export function ConflictNotice({ message, files, detail, onKeep, testID }: ConflictNoticeProps) {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <Notice tone="warning" message={message} testID={`${testID}-message`}>
            <Stack gap="sm">
                <Row gap="sm" wrap stack>
                    <Button size="sm" variant="secondary" label={t('chg.keep')} onPress={onKeep} testID={`${testID}-keep`} />
                </Row>
                {files || detail ? (
                    <Disclosure title={t('failedTurn.details')} open={open} onToggle={() => setOpen((v) => !v)} headerTestID={`${testID}-details-toggle`}>
                        {files ? (
                            <Stack gap="xs" testID={`${testID}-details-text`}>
                                {files.map((path) => {
                                    const name = visibleName(documentName(path));
                                    return (
                                        <Text key={path} role="caption" tone="muted" dir="ltr" numberOfLines={1} ellipsize="middle" accessibilityLabel={name}>
                                            {isolate(middleTruncate(name), 'ltr')}
                                        </Text>
                                    );
                                })}
                            </Stack>
                        ) : (
                            <Text role="caption" tone="muted" dir="ltr" path testID={`${testID}-details-text`}>
                                {detail}
                            </Text>
                        )}
                    </Disclosure>
                ) : null}
            </Stack>
        </Notice>
    );
}
