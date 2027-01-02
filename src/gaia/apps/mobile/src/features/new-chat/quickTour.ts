// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import { appStorage, settleOn, storageSide } from '@/state/appStorage';

const KEY = 'gaia:quick-tour';

interface QuickTourState {
    /** `unread` until the phone has looked; `done` once the tour was closed, finished or passed by with a message. */
    status: 'unread' | 'due' | 'done';
    /** 0 is the invitation, then the steps. */
    step: number;
}

export const useQuickTourStore = create<QuickTourState>(() => ({ status: 'unread', step: 0 }));

export async function loadQuickTour(): Promise<void> {
    const side = storageSide();
    let status: QuickTourState['status'] = 'done';
    try {
        if ((await side.getItem(KEY)) === null) status = 'due';
    } catch (err) {
        console.warn('Could not read whether the quick tour was seen; it stays away until the next launch', err);
    }
    settleOn(side, () => useQuickTourStore.setState((now) => (now.status === 'unread' ? { status } : now)));
}

/** The tour is over, for good. */
export function endQuickTour(): void {
    useQuickTourStore.setState({ status: 'done' });
    appStorage.setItem(KEY, 'done').catch((err: unknown) => console.warn('Could not save that the quick tour was seen', err));
}
