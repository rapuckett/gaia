// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardEvents } from 'react-native-keyboard-controller';
import { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { APPROVAL_ARM_MS, armDelay, buttonsMoved, type ButtonsBox } from '@webui/utils/permissionPrompts.core';

const KEYBOARD_MOVES = ['keyboardWillShow', 'keyboardDidShow', 'keyboardWillHide', 'keyboardDidHide'] as const;

export interface Measurable {
    measureInWindow?(cb: (x: number, y: number, width: number, height: number) => void): void;
}

export interface ApprovalArm {
    /** True once the answer buttons have sat still for APPROVAL_ARM_MS. */
    armed(): boolean;
    /** The buttons just moved: start the wait again. */
    rearm(): void;
    /** The same as `armed()`, as state: the buttons render disabled until it is true. */
    ready: boolean;
    /** The answer buttons were laid out: restarts the wait only if their box in the window moved, per `key`. */
    buttonsLaidOut(key: string, ref: { current: Measurable | null }): void;
    /** Fades the buttons in over the wait, so they are armed exactly when they finish appearing. */
    fadeStyle: ReturnType<typeof useAnimatedStyle>;
}

/**
 * Holds an approval's taps until its buttons have sat still for APPROVAL_ARM_MS since they mounted, so a tap aimed at
 * what was there before can't answer. With `keyboard`, for a card in the chat's footer, each keyboard event starts the
 * wait again, since the keyboard moves that footer. A ref, not state: a press in the same frame as a move reads it disarmed.
 */
export function useApprovalArm({ keyboard = false }: { keyboard?: boolean } = {}): ApprovalArm {
    const ready = useRef(false);
    const [shown, setShown] = useState(false);
    const opacity = useSharedValue(0);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const firstPaint = useRef(Date.now());
    const armedOnce = useRef(false);
    const start = useCallback(() => {
        ready.current = false;
        // Until first armed the wait is capped at APPROVAL_ARM_CAP_MS after first paint; after that every move waits in full.
        const wait = armedOnce.current ? APPROVAL_ARM_MS : armDelay(Date.now() - firstPaint.current);
        opacity.set(withSequence(withTiming(0.45, { duration: 100 }), withTiming(1, { duration: wait })));
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            ready.current = true;
            armedOnce.current = true;
            setShown(true);
        }, wait);
    }, [opacity]);
    const rearm = useCallback(() => {
        setShown(false);
        start();
    }, [start]);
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
                if (was && buttonsMoved(was, now)) rearm();
            });
        },
        [rearm],
    );
    const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
    useEffect(() => {
        firstPaint.current = Date.now();
        armedOnce.current = false;
        start();
        const subs = keyboard ? KEYBOARD_MOVES.map((name) => KeyboardEvents.addListener(name, rearm)) : [];
        return () => {
            clearTimeout(timer.current);
            ready.current = false;
            subs.forEach((sub) => sub.remove());
        };
    }, [keyboard, rearm, start]);
    return useMemo(() => ({ armed: () => ready.current, rearm, buttonsLaidOut, ready: shown, fadeStyle }), [rearm, buttonsLaidOut, shown, fadeStyle]);
}
