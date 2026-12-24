// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState, type ReactNode } from 'react';

import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { useT } from '@/i18n/useT';
import { useDemoStore, useInDemo } from '@/state/demo';
import { EmptyState, Screen } from '@/ui';
import { Monitor } from '@/ui/icons';

import { LeaveDemoSheet } from './DemoPill';
import { useLeaveDemo } from './useLeaveDemo';

function LeaveToPair() {
    const leave = useLeaveDemo();
    useEffect(() => leave(true), [leave]);
    return <Screen banner={null}>{null}</Screen>;
}

/** The PCs this phone knows, in the demo: none, and how to get one. */
function NoPcsInDemo() {
    const t = useT();
    const leave = useLeaveDemo();
    const [confirming, setConfirming] = useState(false);
    return (
        <Screen banner={null} header={<ScreenHeader title={t('mobileApp.pairing.pcs.title')} />}>
            <EmptyState
                icon={Monitor}
                title={t('mobileApp.noPc.needs')}
                message={t('mobileApp.demo.needs.pair')}
                action={{ label: t('mobileApp.demo.leave'), onPress: () => (useDemoStore.getState().changed ? setConfirming(true) : leave(true)) }}
            />
            <LeaveDemoSheet open={confirming} onClose={() => setConfirming(false)} start="leave" pairNext />
        </Screen>
    );
}

/** Around the pairing routes: opened in the demo, by a link or a button, they leave it before anything pairs; the list of PCs says so instead. */
export function PairingRoute({ children, list = false }: { children: ReactNode; list?: boolean }) {
    if (!useInDemo()) return <>{children}</>;
    return list ? <NoPcsInDemo /> : <LeaveToPair />;
}
