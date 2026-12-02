// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useSyncExternalStore } from 'react';

import { Dictation, type DictationDeps, type DictationState } from './dictation';

export interface DictationControl {
    state: DictationState;
    start(): void;
    stop(): void;
    dismissNotice(): void;
    level: { get(): number; subscribe(listener: () => void): () => void };
}

/** One Dictation per composer; it ends when the composer goes away. */
export function useDictation(deps: DictationDeps): DictationControl {
    const ref = useRef<Dictation | null>(null);
    ref.current ??= new Dictation(deps);
    const d = ref.current;
    d.setDeps(deps);
    useEffect(() => () => d.dispose(), [d]);
    const state = useSyncExternalStore(d.subscribe, d.getState, d.getState);
    return {
        state,
        start: () => void d.start(),
        stop: () => d.stop(),
        dismissNotice: () => d.dismissNotice(),
        level: { get: d.getLevel, subscribe: d.subscribeLevel },
    };
}
