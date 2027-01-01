// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useId, useRef, useState } from 'react';

import type { PermissionMode } from '@/api/client.types';
import { NEW_CHAT, useComposerQueueStore } from '@/features/composer/composerQueue';
import { DEFAULT_SWITCHES, stricterMode, useNewChatSwitches, type NewChatSwitches } from '@/features/composer/newChatChoices';
import { useNewChatLine } from '@/features/composer/newChatLine';
import { pcOf, useConnectionStore } from '@/state/connection';

import { useStartMode } from './useStartMode';

const lineInUse = () => (useComposerQueueStore.getState().byChat[NEW_CHAT] ?? []).length > 0;

/** From a mode's arrival until it counts as read: the chip's cross-fade, and a moment to take it in. */
export const MODE_SEEN_MS = 500;

/** A page's own switches. `mode` is null while nobody picked one and nothing was sent: the page shows the PC's setting. */
type OwnSwitches = Omit<NewChatSwitches, 'mode'> & { mode: PermissionMode | null };

const UNTOUCHED: OwnSwitches = { ...DEFAULT_SWITCHES, mode: null };

/** Ask for a mode nobody picked or sent with, so a slip never makes a looser chat. */
const settledMode = (own: OwnSwitches): NewChatSwitches => ({ ...own, mode: own.mode ?? 'ask' });

/** A start page's Private, Internet and permission switches: its own, or, while messages wait for the new chat, theirs. */
export function usePageSwitches(inLine: boolean, initial: Partial<NewChatSwitches>) {
    const page = useId();
    const startMode = useStartMode();
    const [own, setOwn] = useState<OwnSwitches>({ ...UNTOUCHED, ...initial });
    const stored = useNewChatSwitches();
    // The mode the person has had time to read on the chip.
    const [seenMode, setSeenMode] = useState<PermissionMode>(inLine ? stored.mode : (own.mode ?? startMode));
    // Its switches went out with a chat, from here or while another screen was open.
    const usedUp = useNewChatLine((s) => s.usedUp[page] ?? 0);
    const [seenUsedUp, setSeenUsedUp] = useState(usedUp);
    if (usedUp !== seenUsedUp) {
        setSeenUsedUp(usedUp);
        setOwn(UNTOUCHED);
    }
    // A mode picked or sent with belongs to the PC it was for.
    const pc = useConnectionStore((s) => pcOf(s.connection));
    const [seenPc, setSeenPc] = useState(pc);
    if (pc !== seenPc) {
        setSeenPc(pc);
        setOwn((now) => ({ ...now, mode: null }));
        setSeenMode('ask');
    }
    const latest = useRef(own);
    useEffect(() => {
        latest.current = own;
    }, [own]);
    // The chat this page makes: `joined` when messages already waited, `claimed` when its own later ones wait now.
    const joined = useRef(false);
    const claimed = useRef(false);
    // From the start of making that chat until the PC has it.
    const making = useRef(false);
    // The page's own switches, put aside while it has those of the line it joined.
    const before = useRef<OwnSwitches | null>(null);
    // The chat's line can be emptied, on the other page, before the chat is made: the chat keeps the line's last switches.
    useEffect(() => {
        let last = useNewChatSwitches.getState();
        let waiting = lineInUse();
        const follow = () => {
            const waited = waiting;
            waiting = lineInUse();
            if (waiting) {
                last = useNewChatSwitches.getState();
                return;
            }
            if (!waited || !making.current || !(joined.current || claimed.current) || pcOf(useConnectionStore.getState().connection) !== pc) return;
            // In a line of this page's own, they are the page's.
            if (joined.current) before.current = latest.current;
            joined.current = false;
            claimed.current = false;
            latest.current = last;
            setOwn(last);
        };
        const stops = [useNewChatSwitches.subscribe(follow), useComposerQueueStore.subscribe(follow)];
        return () => stops.forEach((stop) => stop());
    }, [pc]);
    const shownMode = inLine ? stored.mode : (own.mode ?? startMode);
    // A mode that asks less counts only once the chip has shown it for a moment; one that asks more, or a pick by hand, at once.
    const loosens = stricterMode(seenMode, shownMode) !== shownMode;
    if (!loosens && seenMode !== shownMode) setSeenMode(shownMode);
    // A message about to send itself keeps what the chip said when its countdown began.
    const [countingDown, setCountingDown] = useState(false);
    // The page stays as it was, chip included, while its new chat opens over it.
    const [opening, setOpening] = useState(false);
    useEffect(() => {
        if (!loosens || countingDown || opening) return undefined;
        const timer = setTimeout(() => setSeenMode(shownMode), MODE_SEEN_MS);
        return () => clearTimeout(timer);
    }, [loosens, countingDown, opening, shownMode]);

    /** Gives the page this mode unless it already has one of its own. */
    const settleMode = useCallback((mode: PermissionMode) => {
        if (latest.current.mode !== null) return;
        latest.current = { ...latest.current, mode };
        setOwn((now) => (now.mode === null ? { ...now, mode } : now));
    }, []);
    /** A text written in this mode joins the one in the box: the stricter of their modes holds for both. */
    const meetMode = useCallback((mode: PermissionMode) => {
        const meet = (now: OwnSwitches) => ({ ...now, mode: now.mode === null ? mode : stricterMode(now.mode, mode) });
        latest.current = meet(latest.current);
        setOwn(meet);
    }, []);
    /**
     * Send was pressed on the page as last drawn: the message keeps the mode the chip had shown by then, whatever the PC's
     * setting does next; only a pick by hand still changes it. False when that mode can't be kept, so nothing may be sent.
     */
    const press = useCallback(() => {
        if (pcOf(useConnectionStore.getState().connection) !== pc) return false;
        const mode = stricterMode(seenMode, shownMode);
        if (lineInUse()) {
            // It joins the waiting messages' chat, whose mode is theirs.
            return mode === (inLine ? shownMode : useNewChatSwitches.getState().mode);
        }
        // The messages it was to join are gone, which would leave it this page's own mode.
        if (inLine && (latest.current.mode ?? mode) !== mode) return false;
        if (latest.current.mode === own.mode) latest.current = { ...latest.current, mode };
        setOwn((now) => (now.mode === own.mode ? { ...now, mode } : now));
        return true;
    }, [pc, inLine, seenMode, shownMode, own.mode]);

    /** The first message to wait brings this page's switches with it. */
    const claim = useCallback(
        (isPrivate: boolean) => {
            if (lineInUse()) return;
            claimed.current = true;
            useNewChatSwitches.setState({ ...settledMode(latest.current), private: isPrivate });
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
            making.current = true;
            before.current = null;
            // Messages that waited keep the Private they were written under, whatever memory is now.
            return (): NewChatSwitches => (isOurs() ? useNewChatSwitches.getState() : { ...settledMode(latest.current), private: latest.current.private && (before.current !== null || !memoryOff) });
        },
        [isOurs],
    );
    /** The chat is made, or isn't going to be: what happens to the line no longer touches this page. */
    const made = useCallback(() => {
        making.current = false;
    }, []);
    return {
        switches: inLine ? stored : { ...own, mode: shownMode },
        /** The mode picked, sent or brought back with text here; null while the page follows the PC's setting. */
        ownMode: own.mode,
        /** A switch turned, or a mode picked, by hand. */
        change: (next: Partial<NewChatSwitches>) => {
            if (next.mode) setSeenMode(next.mode);
            if (inLine) useNewChatSwitches.setState(next);
            else setOwn((now) => ({ ...now, ...next }));
        },
        press,
        /** Told when a dictated message starts, and stops, counting down to send itself. */
        setCountingDown,
        setOpening,
        settleMode,
        meetMode,
        claim,
        takeBack,
        isOurs,
        begin,
        made,
        /** The chat this page made has its first message. */
        sent: () => {
            if (before.current) setOwn(before.current);
            else if (!joined.current) setOwn(UNTOUCHED);
        },
    };
}
