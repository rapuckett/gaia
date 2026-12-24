// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';
import { useCallback, useEffect, type ReactNode } from 'react';

import { endDemo, useInDemo } from '@/state/demo';
import { Screen } from '@/ui';

/** Ends the demo; `pairNext` goes on to how to pair, else the welcome. */
export function useLeaveDemo(): (pairNext: boolean) => void {
    const router = useRouter();
    return useCallback(
        (pairNext) => {
            // Off the demo's chat first: the route outlives the demo, and the next PC doesn't have that chat.
            router.replace('/');
            setTimeout(() => endDemo(pairNext), 0);
        },
        [router],
    );
}

function LeaveToPair() {
    const leave = useLeaveDemo();
    useEffect(() => leave(true), [leave]);
    return <Screen banner={null}>{null}</Screen>;
}

/** Around the pairing routes: opened in the demo, by a link or a button, they leave it before anything pairs. */
export function PairingRoute({ children }: { children: ReactNode }) {
    return useInDemo() ? <LeaveToPair /> : <>{children}</>;
}
