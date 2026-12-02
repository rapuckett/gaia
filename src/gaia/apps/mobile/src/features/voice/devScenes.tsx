// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';

import { Screen, UIProvider } from '@/ui';

import { MicDeniedCard, MicExplainer } from './MicAccess';
import type { MicPermission, MicStatus } from './micPermission';
import { useMicAccess } from './useMicAccess';

export type MicScene = 'explainer-ios' | 'explainer-android' | 'denied-ios' | 'denied-android' | 'can-ask-again-android' | 'blocked-live';

export const MIC_SCENES: readonly MicScene[] = ['explainer-ios', 'explainer-android', 'denied-ios', 'denied-android', 'can-ask-again-android', 'blocked-live'];

const fake = (status: MicStatus): MicPermission => ({ get: async () => status, request: async () => status, openSettings: async () => undefined });

/** The denied card sits in a voice screen; the gallery gives it a plain one. */
function Card({ children }: { children: React.ReactNode }) {
    return (
        <Screen width="flow" banner={null}>
            {children}
        </Screen>
    );
}

/** The real hook on a permission that was refused once and may still be asked: a tap shows the explainer again. */
function Live({ status }: { status: MicStatus }) {
    const mic = useMicAccess({ permission: fake(status) });
    useEffect(() => {
        void mic.ask();
        // Once, as a tap would.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <Card>{mic.element}</Card>;
}

export function MicSceneView({ scene }: { scene: MicScene }) {
    const none = () => undefined;
    return (
        <UIProvider>
            {scene === 'explainer-ios' ? <MicExplainer os="ios" onContinue={none} onNotNow={none} /> : null}
            {scene === 'explainer-android' ? <MicExplainer os="android" onContinue={none} onNotNow={none} /> : null}
            {scene === 'denied-ios' ? <Card><MicDeniedCard os="ios" onOpenSettings={none} /></Card> : null}
            {scene === 'denied-android' ? <Card><MicDeniedCard os="android" onOpenSettings={none} /></Card> : null}
            {scene === 'can-ask-again-android' ? <Live status="denied" /> : null}
            {scene === 'blocked-live' ? <Live status="blocked" /> : null}
        </UIProvider>
    );
}
