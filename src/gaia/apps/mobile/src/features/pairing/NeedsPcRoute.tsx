// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';

import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { Screen } from '@/ui';

import { NeedsPc, usePcMissing } from './NeedsPc';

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
