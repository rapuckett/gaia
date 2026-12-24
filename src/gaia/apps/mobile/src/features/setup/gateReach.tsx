// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext } from 'react';

import { usePcReach, type PcReach } from '@/state/pcReach';

const GateReachContext = createContext<'unknown' | 'unreachable' | null>(null);

/** Provided by the setup gate while its check hasn't reached the PC; null once the PC has answered, when the status reads take over. */
export const GateReachProvider = GateReachContext.Provider;

export function useGateReach(): 'unknown' | 'unreachable' | null {
    return useContext(GateReachContext);
}

/** For whatever sends: the gate's word first, as the published one still says `answered` while the app's first screen mounts. */
export function useReachToSend(): PcReach {
    const gate = useGateReach();
    const published = usePcReach();
    return gate ?? published;
}
