// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { IndexFailure } from '@webui/types';
import { indexFailureText } from '@webui/utils/documentLibrary.core';

import type { Message, StreamEvent } from '@/api/client.types';
import { useT } from '@/i18n/useT';
import { Stack, Text } from '@/ui';

/** Documents a saved reply's turn couldn't index, under either name. */
export function indexFailuresOf(message: Message): IndexFailure[] {
    const m = message as { indexFailures?: IndexFailure[] | null; index_failures?: IndexFailure[] | null };
    return m.indexFailures ?? m.index_failures ?? [];
}

/** The same from a finished turn's `done`, shown until the saved reply carries them. */
export function indexFailuresFromEvents(events: readonly StreamEvent[]): IndexFailure[] {
    for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i] as { type: string; index_failures?: IndexFailure[] | null };
        if (e.type === 'done') return e.index_failures ?? [];
    }
    return [];
}

/** Under the answer, one line per document, worded from the catalog; the PC's own error never shows here. */
export function IndexFailureNotices({ failures }: { failures: readonly IndexFailure[] }) {
    const t = useT();
    if (failures.length === 0) return null;
    return (
        <Stack gap="xs" paddingY="xs" testID="index-failures">
            {failures.map((failure, i) => (
                <Text key={`${i}-${failure.doc}`} role="caption" tone="secondary">
                    {indexFailureText(t, failure, 'mobileApp.chat.indexFailureNoKind')}
                </Text>
            ))}
        </Stack>
    );
}
