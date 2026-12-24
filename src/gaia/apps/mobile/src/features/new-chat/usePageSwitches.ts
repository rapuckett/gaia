// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useId, useRef, useState } from 'react';

import { NEW_CHAT, useComposerQueueStore } from '@/features/composer/composerQueue';
import { DEFAULT_SWITCHES, useNewChatSwitches, type NewChatSwitches } from '@/features/composer/newChatChoices';
import { useNewChatLine } from '@/features/composer/newChatLine';

const lineInUse = () => (useComposerQueueStore.getState().byChat[NEW_CHAT] ?? []).length > 0;

/** A start page's Private, Internet and permission switches: its own, or, while messages wait for the new chat, theirs. */
export function usePageSwitches(inLine: boolean, initial: Partial<NewChatSwitches>) {
    const page = useId();
    const [own, setOwn] = useState<NewChatSwitches>({ ...DEFAULT_SWITCHES, ...initial });
    const stored = useNewChatSwitches();
    // Its switches went out with a chat, from here or while another screen was open.
    const usedUp = useNewChatLine((s) => s.usedUp[page] ?? 0);
    const [seenUsedUp, setSeenUsedUp] = useState(usedUp);
    if (usedUp !== seenUsedUp) {
        setSeenUsedUp(usedUp);
        setOwn(DEFAULT_SWITCHES);
    }
    const latest = useRef(own);
    useEffect(() => {
        latest.current = own;
    }, [own]);
    // The chat this page makes: `joined` when messages already waited, `claimed` when its own later ones wait now.
    const joined = useRef(false);
    const claimed = useRef(false);

    /** The first message to wait brings this page's switches with it. */
    const claim = useCallback(
        (isPrivate: boolean) => {
            if (lineInUse()) return;
            claimed.current = true;
            useNewChatSwitches.setState({ ...latest.current, private: isPrivate });
            useNewChatLine.setState({ writer: page });
        },
        [page],
    );
    /** This page took the last text out of the line, so the switches come along; the other page keeps its own. */
    const takeBack = useCallback(() => {
        if (lineInUse()) return;
        latest.current = { ...useNewChatSwitches.getState() };
        setOwn(latest.current);
        useNewChatSwitches.setState(DEFAULT_SWITCHES);
        useNewChatLine.setState({ writer: null });
    }, []);
    const isOurs = useCallback(() => lineInUse() && (joined.current || claimed.current), []);
    /** For a chat this page starts making: reads what it should have. Messages the other page puts in line meanwhile don't change it. */
    const begin = useCallback(
        (memoryOff: boolean) => {
            joined.current = lineInUse();
            claimed.current = false;
            return (): NewChatSwitches => (isOurs() ? useNewChatSwitches.getState() : { ...latest.current, private: latest.current.private && !memoryOff });
        },
        [isOurs],
    );
    return {
        switches: inLine ? stored : own,
        change: (next: Partial<NewChatSwitches>) => (inLine ? useNewChatSwitches.setState(next) : setOwn((now) => ({ ...now, ...next }))),
        claim,
        takeBack,
        isOurs,
        begin,
        /** The chat this page made has its first message. */
        sent: () => {
            if (!joined.current) setOwn(DEFAULT_SWITCHES);
        },
    };
}
