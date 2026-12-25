// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState, useSyncExternalStore } from 'react';

import { Dictation, type DictationDeps, type DictationState } from './dictation';

export interface DictationControl {
    state: DictationState;
    /** Listens in `tag`; resolves once listening, or once a refusal is reported. */
    start(tag: string): Promise<void>;
    stop(): void;
    /** Stops at once, with the words heard so far put in the box. */
    end(): void;
    /** Send now, during the pause countdown. */
    sendNow(): void;
    dismissNotice(): void;
    level: { get(): number; subscribe(listener: () => void): () => void };
}

/** One Dictation per composer; it ends when the composer goes away. */
export function useDictation(deps: DictationDeps): DictationControl {
    const [d] = useState(() => new Dictation(deps));
    useEffect(() => d.setDeps(deps));
    useEffect(() => () => d.dispose(), [d]);
    const state = useSyncExternalStore(d.subscribe, d.getState, d.getState);
    return {
        state,
        start: (tag) => d.start(tag),
        stop: () => d.stop(),
        end: () => d.end(),
        sendNow: () => d.sendNow(),
        dismissNotice: () => d.dismissNotice(),
        level: { get: d.getLevel, subscribe: d.subscribeLevel },
    };
}
