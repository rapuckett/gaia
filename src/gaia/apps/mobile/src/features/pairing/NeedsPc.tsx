// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';

import { useGaiaClient } from '@/data/GaiaClientProvider';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { openPairing } from '@/features/voice/pairRoute';
import { useT } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { Button, EmptyState, Notice, Screen, Stack, Text } from '@/ui';
import { Monitor } from '@/ui/icons';

/** True while no PC is connected: everything read from or sent to the PC waits for pairing. */
export function usePcMissing(): boolean {
    return useGaiaClient() === null;
}

/** The person chose "Look around first" and no PC is connected yet: the app-wide pair notice and the drawer's line show. */
export function useLookingAround(): boolean {
    const browsing = useConnectionStore((s) => s.browsing);
    return usePcMissing() && browsing;
}

function pair() {
    void openPairing();
}

/** The calm empty state for a screen whose content lives on the PC. */
export function NeedsPc({ message }: { message?: string }) {
    const t = useT();
    return (
        <EmptyState
            icon={Monitor}
            title={t('mobileApp.noPc.needs')}
            message={message ?? t('mobileApp.noPc.needsBody')}
            action={{ label: t('mobileApp.noPc.pair'), onPress: pair }}
        />
    );
}

/** A whole screen in place of one that needs the PC, with the menu button so the person can go elsewhere. */
export function NeedsPcScreen() {
    return (
        <Screen width="flow" header={<ScreenHeader />}>
            <NeedsPc />
        </Screen>
    );
}

/** Renders the screen, or `NeedsPcScreen` while no PC is connected; the drawer wraps every PC-only route in it. */
export function NeedsPcRoute({ children }: { children: ReactNode }) {
    return usePcMissing() ? <NeedsPcScreen /> : <>{children}</>;
}

/** The one-line form, for a list inside the drawer. */
export function NeedsPcLine({ message }: { message: string }) {
    const t = useT();
    return (
        <Stack paddingX="gutter" paddingY="sm" gap="sm" align="start" testID="needs-pc-line">
            <Text role="label" tone="muted">{message}</Text>
            <Button size="sm" label={t('mobileApp.noPc.pair')} onPress={pair} />
        </Stack>
    );
}

/** The app banner's notice while the person looks around with no PC: not dismissable, it goes once a PC is paired. */
export function NoPcNotice() {
    const t = useT();
    return (
        <Notice
            tone="info"
            title={t('mobileApp.noPc.title')}
            message={t('mobileApp.noPc.body')}
            action={{ label: t('mobileApp.noPc.pair'), onPress: pair }}
            testID="banner-no-pc"
        />
    );
}
