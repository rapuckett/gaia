// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useGaiaClient } from '@/data/GaiaClientProvider';
import { openPairing } from '@/features/voice/pairRoute';
import { useT } from '@/i18n/useT';
import type { ComponentProps, ReactNode } from 'react';

import { EmptyState, Screen } from '@/ui';
import { Monitor } from '@/ui/icons';

/** True while no PC is connected: everything read from or sent to the PC waits for pairing. */
export function usePcMissing(): boolean {
    return useGaiaClient() === null;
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

/** A whole screen of the pair prompt; it carries the Pair button. */
export function NeedsPcPage({ header, width = 'flow' }: { header?: ReactNode; width?: ComponentProps<typeof Screen>['width'] }) {
    return (
        <Screen width={width} header={header} banner={null}>
            <NeedsPc />
        </Screen>
    );
}
