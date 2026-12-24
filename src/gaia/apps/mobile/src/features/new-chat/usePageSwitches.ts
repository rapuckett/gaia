// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';

import { NEW_CHAT, useComposerQueueStore } from '@/features/composer/composerQueue';
import { DEFAULT_SWITCHES, useNewChatSwitches, type NewChatSwitches } from '@/features/composer/newChatChoices';

const lineInUse = () => (useComposerQueueStore.getState().byChat[NEW_CHAT] ?? []).length > 0;

/** A start page's Private, Internet and permission switches: its own, or, while messages wait for the new chat, theirs. */
export function usePageSwitches(inLine: boolean, initial: Partial<NewChatSwitches>) {
    const [own, setOwn] = useState<NewChatSwitches>({ ...DEFAULT_SWITCHES, ...initial });
    const stored = useNewChatSwitches();
    const latest = useRef(own);
    useEffect(() => {
        latest.current = own;
    }, [own]);
    // Texts taken back into the box keep their switches; once the chat has them, these are the defaults again.
    const wasInLine = useRef(inLine);
    useEffect(() => {
        if (wasInLine.current && !inLine) {
            setOwn({ ...useNewChatSwitches.getState() });
            useNewChatSwitches.setState(DEFAULT_SWITCHES);
        }
        wasInLine.current = inLine;
    }, [inLine]);
    const claimed = useRef(false);
    const claim = useCallback((isPrivate: boolean) => {
        if (lineInUse()) return;
        claimed.current = true;
        useNewChatSwitches.setState({ ...latest.current, private: isPrivate });
    }, []);
    return {
        switches: inLine ? stored : own,
        change: (next: Partial<NewChatSwitches>) => (inLine ? useNewChatSwitches.setState(next) : setOwn((now) => ({ ...now, ...next }))),
        /** The first message to wait brings this page's switches with it. */
        claim,
        /** For a chat this page starts making: reads what it should have. Messages the other page puts in line meanwhile don't change it. */
        begin: (memoryOff: boolean) => {
            const joins = lineInUse();
            claimed.current = false;
            return (): NewChatSwitches => (lineInUse() && (joins || claimed.current) ? useNewChatSwitches.getState() : { ...latest.current, private: latest.current.private && !memoryOff });
        },
        reset: () => setOwn(DEFAULT_SWITCHES),
    };
}
