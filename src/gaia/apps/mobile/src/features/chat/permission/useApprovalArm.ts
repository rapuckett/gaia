// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardEvents } from 'react-native-keyboard-controller';
import { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { APPROVAL_ARM_MS } from '@webui/utils/permissionPrompts.core';

const KEYBOARD_MOVES = ['keyboardWillShow', 'keyboardDidShow', 'keyboardWillHide', 'keyboardDidHide'] as const;

export interface ApprovalArm {
    /** True once the answer buttons have sat still for APPROVAL_ARM_MS. */
    armed(): boolean;
    /** The buttons just moved: start the wait again. */
    rearm(): void;
    /** The same as `armed()`, as state: the buttons render disabled until it is true. */
    ready: boolean;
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
    const start = useCallback(() => {
        ready.current = false;
        opacity.value = withSequence(withTiming(0.45, { duration: 100 }), withTiming(1, { duration: APPROVAL_ARM_MS }));
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            ready.current = true;
            setShown(true);
        }, APPROVAL_ARM_MS);
    }, [opacity]);
    const rearm = useCallback(() => {
        setShown(false);
        start();
    }, [start]);
    const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
    useEffect(() => {
        start();
        const subs = keyboard ? KEYBOARD_MOVES.map((name) => KeyboardEvents.addListener(name, rearm)) : [];
        return () => {
            clearTimeout(timer.current);
            ready.current = false;
            subs.forEach((sub) => sub.remove());
        };
    }, [keyboard, rearm, start]);
    return useMemo(() => ({ armed: () => ready.current, rearm, ready: shown, fadeStyle }), [rearm, shown, fadeStyle]);
}
