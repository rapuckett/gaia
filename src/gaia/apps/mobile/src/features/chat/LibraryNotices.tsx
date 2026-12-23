// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { libraryNoticeId, libraryNoticeText, type LibraryNotice } from '@webui/utils/libraryNotices.core';

import type { Message, StreamEvent } from '@/api/client.types';
import { ltr, useT } from '@/i18n/useT';
import { Stack, Text } from '@/ui';

/** Notices on a saved reply; the PC keeps them with the message, under either name. */
export function libraryNoticesOf(message: Message): LibraryNotice[] {
    const m = message as { libraryNotices?: LibraryNotice[] | null; library_notices?: LibraryNotice[] | null };
    return m.libraryNotices ?? m.library_notices ?? [];
}

/** Notices from a finished turn's `done`, shown until the saved reply carries them. */
export function libraryNoticesFromEvents(events: readonly StreamEvent[]): LibraryNotice[] {
    for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i] as { type: string; library_notices?: LibraryNotice[] | null };
        if (e.type === 'done') return e.library_notices ?? [];
    }
    return [];
}

/**
 * What the PC said about files it kept or could not add: small centered lines above the reply,
 * in the phone's language with each name kept left to right. A notice saved before notices had
 * keys is English from the PC and reads left to right as it was saved.
 */
export function LibraryNotices({ notices }: { notices: readonly LibraryNotice[] }) {
    const t = useT();
    if (notices.length === 0) return null;
    return (
        <Stack gap="xs" paddingY="sm" testID="library-notices" accessibilityRole="text">
            {notices.map((notice, i) =>
                typeof notice === 'string' ? (
                    <Text key={`${i}-${notice}`} role="caption" align="center" dir="ltr">
                        {notice}
                    </Text>
                ) : (
                    <Text key={`${i}-${libraryNoticeId(notice)}`} role="caption" align="center">
                        {libraryNoticeText(t, notice, ltr)}
                    </Text>
                ),
            )}
        </Stack>
    );
}
