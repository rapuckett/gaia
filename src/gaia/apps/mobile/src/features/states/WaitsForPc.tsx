// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { isPcAwayError } from '@/api/errors';
import { useT } from '@/i18n/useT';
import { useWaitsForPc } from '@/state/pcReach';
import { FirstLine, Row, Spinner, Stack, Swap, Text, type TextProps, Presence } from '@/ui';

type WaitKey = 'mobileApp.unreachable.waits' | 'mobileApp.unreachable.chat' | 'mobileApp.chats.listUnavailable';

/** One calm line where a list or chat goes while the PC can't be reached; it fills in by itself, so there is nothing to tap. */
export function WaitsForPc({ message = 'mobileApp.unreachable.waits', fill = false }: { message?: WaitKey; fill?: boolean }) {
    const t = useT();
    return (
        <Presence show kind={fill ? 'fade' : 'height'} style={fill ? { flex: 1 } : undefined}>
            <Stack flex={fill ? 1 : undefined} justify="center" align="center" paddingX="lg" paddingY="xl" testID="waits-for-pc">
                <Text role="label" tone="muted" align="center">{t(message)}</Text>
            </Stack>
        </Presence>
    );
}

/** A read's failure to show: null while it is only the PC being away, so the screen waits for it instead. */
export function useReadError<E>(error: E): E | null {
    const away = useWaitsForPc();
    return !error || (away && isPcAwayError(error)) ? null : error;
}

/**
 * "Loading…" for a part of a screen that is read from the PC; the calm line once the PC can't be reached, so it never
 * spins for good. `quiet` leaves the line out where another part of the screen already says it.
 */
export function PcLoading({ label, role = 'label', tone = 'muted', quiet = false, testID }: { label: string; role?: TextProps['role']; tone?: TextProps['tone']; quiet?: boolean; testID?: string }) {
    const t = useT();
    const away = useWaitsForPc();
    return (
        <Swap keyed={away}>
            {away ? (
                quiet ? null : <Text role={role} tone="muted" testID="waits-for-pc">{t('mobileApp.unreachable.waits')}</Text>
            ) : (
                <Row align="start" gap="sm" testID={testID}>
                    <FirstLine role={role}>
                        <Spinner size="sm" />
                    </FirstLine>
                    <Text role={role} tone={tone}>{label}</Text>
                </Row>
            )}
        </Swap>
    );
}
