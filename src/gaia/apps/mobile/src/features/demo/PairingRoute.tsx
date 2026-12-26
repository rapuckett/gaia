// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';

import { translateDraw } from '@webui/i18n/registry';

import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { useT } from '@/i18n/useT';
import { useDemoStore, useInDemo } from '@/state/demo';
import { EmptyState, Screen } from '@/ui';
import { Monitor } from '@/ui/icons';

import { LeaveDemoSheet } from './DemoPill';
import { useLeaveDemo } from './useLeaveDemo';

/** A link can come from another app, so leaving waits for a yes; staying drops the link. */
function AskToPair() {
    const t = useT();
    const router = useRouter();
    return (
        <Screen banner={null} header={<ScreenHeader title={translateDraw(t.locale, 'mobileApp.pairing.pcs.title')} />}>
            <EmptyState icon={Monitor} title={t('mobileApp.noPc.needs')} message={t('mobileApp.demo.needs.pair')} />
            <LeaveDemoSheet
                open
                onClose={(leaving) => {
                    if (leaving) return;
                    if (router.canGoBack()) router.back();
                    else router.replace('/');
                }}
                start="leave"
                pairNext
            />
        </Screen>
    );
}

/** The PCs this phone knows, in the demo: none, and how to get one. */
function NoPcsInDemo() {
    const t = useT();
    const leave = useLeaveDemo();
    const [confirming, setConfirming] = useState(false);
    return (
        <Screen banner={null} header={<ScreenHeader title={translateDraw(t.locale, 'mobileApp.pairing.pcs.title')} />}>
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

/** Around the pairing routes: opened in the demo, by a link or a button, they ask to leave it before anything pairs; the list of PCs says so instead. */
export function PairingRoute({ children, list = false }: { children: ReactNode; list?: boolean }) {
    if (!useInDemo()) return <>{children}</>;
    return list ? <NoPcsInDemo /> : <AskToPair />;
}
