// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GestureResponderEvent } from 'react-native';
import { KeyboardEvents } from 'react-native-keyboard-controller';
import { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { APPROVAL_ARM_MS, armDelay, buttonsMoved, type ButtonsBox } from '@webui/utils/permissionPrompts.core';

import { afterDrawn } from './afterDrawn';
import { slidBack, touchBegan, touchTime } from './touchTime';

const KEYBOARD_MOVES = ['keyboardWillShow', 'keyboardDidShow', 'keyboardWillHide', 'keyboardDidHide'] as const;

/** Once Deny is taken back, how long before it can be again: a card that moves now and then stays mostly deniable. */
export const DENY_RETAKE_MS = 1000;

/** How long an allow waits after the request itself is replaced: it has to be read again. */
export const CONTENT_ARM_MS = 1000;

/** How long after a touch of unknown time was refused, or after the wait ended, another may count: touches queued behind a busy app arrive together. */
export const UNTIMED_GAP_MS = 100;

/** The last wait begun by any card: one that goes and comes back never repeats a number. */
let lastWait = 0;

export interface Measurable {
    measureInWindow?(cb: (x: number, y: number, width: number, height: number) => void): void;
}

/** What an allow's present press may answer: the wait it began in, 0 for none, undefined without a press. */
export type PressTurn = number | undefined;

export interface ApprovalArm {
    /** True once the answer buttons have sat still for APPROVAL_ARM_MS: what any allow waits for. */
    armed(): boolean;
    /** The present wait's number, never 0 and never another card's: the same one twice means nothing started the wait over in between. */
    turn(): number;
    /**
     * A finger came down on an allow, at `at` by its own time: the wait it may answer (`turn()`), or 0 when it may not,
     * having begun before that wait ended. One whose time can't be right is refused once, then a later one counts by when
     * it got here, so a phone whose touches use another clock costs one more tap and never locks an allow.
     */
    pressBegan(at: number | undefined): number;
    /** `pressBegan` for a button's `onPressIn`; a finger that slid off it and back keeps `was`, what it could answer as it came down. */
    pressIn(e: GestureResponderEvent, was: PressTurn): number;
    /** The same for Deny, but never later than APPROVAL_ARM_CAP_MS after its wait began, and from then on live until the card settles: one that keeps moving can always be denied. */
    denyArmed(): boolean;
    /** The buttons just moved: start the wait again. */
    rearm(): void;
    /** Deny moved too, so it waits again even when it was already let through. */
    rearmDeny(): void;
    /** New content under the same id: allows wait CONTENT_ARM_MS, Deny as after any move. */
    rearmContent(): void;
    /** The same as `armed()`, as state: the buttons render disabled until it is true. */
    ready: boolean;
    /** The same as `denyArmed()`, as state. */
    denyReady: boolean;
    /** The answer buttons were laid out: restarts the wait only if their box in the window moved, per `key`. */
    buttonsLaidOut(key: string, ref: { current: Measurable | null }): void;
    /** Fades the buttons in over the wait, so they are armed exactly when they finish appearing. */
    fadeStyle: ReturnType<typeof useAnimatedStyle>;
}

/**
 * Holds an approval's taps until its buttons have sat still for APPROVAL_ARM_MS, so a tap aimed at what was there before
 * can't answer. An allow's wait counts from the first frame drawn with them, Deny's from their commit. With `keyboard`,
 * for a card in the chat's footer, each keyboard event starts the wait again, since the keyboard moves that footer. While `hold` is set no allow's wait runs: it starts when `hold` clears.
 * Nor does it while `arriving`, as the buttons fade or slide in; Deny's goes on. A ref, not state: a press in the same frame as a move reads it disarmed.
 */
export function useApprovalArm({ keyboard = false, hold = false, arriving = false }: { keyboard?: boolean; hold?: boolean; arriving?: boolean } = {}): ApprovalArm {
    const ready = useRef(false);
    const holding = useRef(hold);
    const coming = useRef(arriving);
    const [shown, setShown] = useState(false);
    // Its wait starts over once the hold clears, whatever it had reached before.
    const [held, setHeld] = useState(hold);
    if (held !== hold) {
        setHeld(hold);
        setShown(false);
    }
    const opacity = useSharedValue(0);
    const stopWait = useRef<() => void>(() => {});
    // On performance.now()'s clock, as touches are: the card's commit, the end of its present wait, and when the app got to it.
    const shownAt = useRef(0);
    const due = useRef(Infinity);
    const openedAt = useRef(0);
    const lastTouch = useRef(-Infinity);
    const untimedAt = useRef<number | null>(null);
    const denyReady = useRef(false);
    const [denyShown, setDenyShown] = useState(false);
    const denyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    // When Deny's present wait began: its first paint, or the move that disarmed it.
    const denyHeldSince = useRef(0);
    // When that wait is over, by the clock: a busy app runs its timers late, and a tap made meanwhile still counts.
    const denyDue = useRef(Infinity);
    const denyOn = useCallback(() => denyReady.current || Date.now() >= denyDue.current, []);
    const turn = useRef(0);
    const startedAt = useRef(0);
    // The length of Deny's present wait: under APPROVAL_ARM_MS, the cap is what opens it.
    const denyWait = useRef(APPROVAL_ARM_MS);
    const allowNotBefore = useRef(0);
    const denyTakenAt = useRef(-Infinity);
    const waitToAllow = useCallback(() => {
        stopWait.current();
        if (holding.current || coming.current) return;
        stopWait.current = afterDrawn(
            Math.max(APPROVAL_ARM_MS, allowNotBefore.current - Date.now()),
            (at) => {
                due.current = at;
                openedAt.current = performance.now();
                ready.current = true;
                setShown(true);
            },
            () => {
                turn.current = lastWait += 1;
                ready.current = false;
                setShown(false);
            },
        );
    }, []);
    const start = useCallback((denyMoved?: boolean) => {
        turn.current = lastWait += 1;
        const now = Date.now();
        // A card that sat still this long has settled, whatever its last wait was.
        if (now - startedAt.current >= APPROVAL_ARM_MS) denyWait.current = APPROVAL_ARM_MS;
        startedAt.current = now;
        const denyWasOn = denyOn();
        // The cap let it through a card that keeps moving: no move takes it back until the card settles.
        const denyKept = denyWasOn && (now - denyTakenAt.current < DENY_RETAKE_MS || denyWait.current < APPROVAL_ARM_MS || (!ready.current && !denyMoved));
        ready.current = false;
        opacity.set(withSequence(withTiming(0.45, { duration: 100 }), withTiming(1, { duration: APPROVAL_ARM_MS })));
        waitToAllow();
        if (denyKept) return;
        setDenyShown(false);
        if (denyWasOn) {
            denyTakenAt.current = now;
            denyHeldSince.current = now;
        }
        denyReady.current = false;
        clearTimeout(denyTimer.current);
        const wait = armDelay(Date.now() - denyHeldSince.current);
        denyWait.current = wait;
        denyDue.current = Date.now() + wait;
        denyTimer.current = setTimeout(() => {
            denyReady.current = true;
            setDenyShown(true);
        }, wait);
    }, [opacity, denyOn, waitToAllow]);
    const rearm = useCallback(() => {
        setShown(false);
        start();
    }, [start]);
    const rearmDeny = useCallback(() => {
        setShown(false);
        start(true);
    }, [start]);
    const rearmContent = useCallback(() => {
        allowNotBefore.current = Date.now() + CONTENT_ARM_MS;
        rearm();
    }, [rearm]);
    // Before paint, so no tap lands between the hold and its effect.
    useLayoutEffect(() => {
        if (holding.current === hold) return;
        holding.current = hold;
        if (hold) {
            ready.current = false;
            stopWait.current();
        } else start();
    }, [hold, start]);
    // Else the button looks ready through the wait that follows the arrival.
    const [wasArriving, setWasArriving] = useState(arriving);
    if (wasArriving !== arriving) {
        setWasArriving(arriving);
        if (arriving) setShown(false);
    }
    useLayoutEffect(() => {
        if (coming.current === arriving) return;
        coming.current = arriving;
        if (arriving) {
            turn.current = lastWait += 1;
            ready.current = false;
        }
        waitToAllow();
    }, [arriving, waitToAllow]);
    const seen = useRef(new Map<string, ButtonsBox>());
    const buttonsLaidOut = useCallback(
        (key: string, ref: { current: Measurable | null }) => {
            const node = ref.current;
            if (!node?.measureInWindow) {
                rearm();
                return;
            }
            node.measureInWindow((left, top, width, height) => {
                const was = seen.current.get(key) ?? null;
                const now = { left, top, width, height };
                seen.current.set(key, now);
                // The first box is where the buttons mounted, which the wait already covers.
                // 'bar' holds Deny, and 'card' all the answers.
                if (was && buttonsMoved(was, now)) (key === 'bar' || key === 'card' ? rearmDeny : rearm)();
            });
        },
        [rearm, rearmDeny],
    );
    const pressBegan = useCallback((at: number | undefined) => {
        const now = performance.now();
        const began = touchBegan(at, { now, shown: shownAt.current, due: due.current, last: lastTouch.current });
        if (began !== 'unknown') {
            lastTouch.current = at!;
            return ready.current && began === 'after' ? turn.current : 0;
        }
        if (untimedAt.current === null) {
            untimedAt.current = now;
            return 0;
        }
        return ready.current && now - Math.max(untimedAt.current, openedAt.current) >= UNTIMED_GAP_MS ? turn.current : 0;
    }, []);
    const pressIn = useCallback((e: GestureResponderEvent, was: PressTurn) => (slidBack(e) ? was ?? 0 : pressBegan(touchTime(e))), [pressBegan]);
    const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
    useLayoutEffect(() => {
        shownAt.current = performance.now();
        denyReady.current = false;
        denyDue.current = Infinity;
        denyHeldSince.current = Date.now();
        denyTakenAt.current = -Infinity;
        start();
        const subs = keyboard ? KEYBOARD_MOVES.map((name) => KeyboardEvents.addListener(name, rearm)) : [];
        return () => {
            stopWait.current();
            clearTimeout(denyTimer.current);
            ready.current = false;
            denyReady.current = false;
            denyDue.current = Infinity;
            subs.forEach((sub) => sub.remove());
        };
    }, [keyboard, rearm, start]);
    return useMemo(() => ({ armed: () => ready.current, turn: () => turn.current, pressBegan, pressIn, denyArmed: denyOn, rearm, rearmDeny, rearmContent, buttonsLaidOut, ready: shown && !hold && !held && !arriving, denyReady: denyShown, fadeStyle }), [denyOn, pressBegan, pressIn, rearm, rearmDeny, rearmContent, buttonsLaidOut, shown, hold, held, arriving, denyShown, fadeStyle]);
}
