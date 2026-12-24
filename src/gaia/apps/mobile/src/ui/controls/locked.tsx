// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Presence } from '../motion/Presence';
import { Lock } from '../icons';
import { Text } from '../text/Text';
import { motion } from '../tokens/generated';
import { Icon } from './Icon';

/** A control a setting holds fixed (an admin, a policy, the PC, a run mode): drawn with a lock, announced disabled, and a tap says why. */
export interface Locked {
    /** The setting's own lock sentence, the one its group's lock line shows. */
    reason: string;
    /**
     * Set for a lock that comes and goes with the PC, true while it holds: no lock mark, the control fades both ways,
     * and it answers a tap even while `disabled`. Pass it in both states so the control stays mounted.
     */
    away?: boolean;
}

export const AWAY_OPACITY = 0.45;

export const holds = (locked: Locked | undefined): boolean => !!locked && locked.away !== false;

export const LOCK_REASON_MS = 5000;

/** The small lock on a locked control's first line; decorative, so a screen reader skips it. */
export function LockMark() {
    return <Icon icon={Lock} size="sm" tone="muted" />;
}

/** Which locked control was tapped and why; clears after 5 s, or at once when nothing is locked any more. */
export function useLockReason(anyLocked: boolean) {
    const [shown, setShown] = useState<{ key: string; reason: string } | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stop = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    }, []);
    const show = useCallback(
        (key: string, reason: string) => {
            stop();
            setShown({ key, reason });
            timer.current = setTimeout(() => {
                timer.current = null;
                setShown(null);
            }, LOCK_REASON_MS);
        },
        [stop],
    );
    useEffect(() => stop, [stop]);
    const [wasLocked, setWasLocked] = useState(anyLocked);
    if (wasLocked !== anyLocked) {
        setWasLocked(anyLocked);
        if (!anyLocked) setShown(null);
    }
    useEffect(() => {
        if (!anyLocked) stop();
    }, [anyLocked, stop]);
    return { shown: anyLocked ? shown : null, show };
}

const GroupContext = createContext<((reason: string) => void) | null>(null);

/** One reason line for a row of controls too narrow to carry their own, such as icon buttons. */
export function LockGroup({ locked, inset, style, testID, children }: { locked: Locked; /** Side padding for the reason, where the group runs to the screen's edges. */ inset?: number; style?: StyleProp<ViewStyle>; testID?: string; children?: ReactNode }) {
    const lock = useLockReason(holds(locked));
    const { show } = lock;
    const say = useCallback((reason: string) => show('group', reason), [show]);
    return (
        <View style={style}>
            <GroupContext value={say}>{children}</GroupContext>
            <View style={{ paddingHorizontal: inset }}>
                <LockReason reason={lock.shown?.reason ?? null} testID={testID} />
            </View>
        </View>
    );
}

/** What a control needs to take `locked`: whether it holds, and where its reason shows. */
export function useLockable(locked: Locked | undefined) {
    const held = holds(locked);
    const group = use(GroupContext);
    const own = useLockReason(held);
    const { show } = own;
    const press = (key = 'self', reason = locked?.reason) => {
        if (!reason) return;
        if (group) group(reason);
        else show(key, reason);
    };
    return { held, away: held && locked?.away === true, mark: held && locked?.away === undefined, press, shown: group ? null : own.shown };
}

/** A fade that moves nothing, so Reduce Motion keeps it. */
export function useAwayFade(away: boolean) {
    const opacity = useSharedValue(away ? AWAY_OPACITY : 1);
    useEffect(() => {
        opacity.value = withTiming(away ? AWAY_OPACITY : 1, { duration: motion.duration.Fast, reduceMotion: ReduceMotion.Never });
    }, [away, opacity]);
    return useAnimatedStyle(() => ({ opacity: opacity.value }));
}

function Fading({ away, style, ...rest }: ViewProps & { away: boolean }) {
    const fade = useAwayFade(away);
    return <Animated.View {...rest} style={[style, fade]} />;
}

/** A control's own box; with `locked` it fades as the PC leaves and returns. */
export function LockBox({ locked, ...rest }: ViewProps & { locked?: Locked }) {
    return locked?.away !== undefined ? <Fading away={locked.away} {...rest} /> : <View {...rest} />;
}

/** The reason under a tapped locked control: a warning line whose height grows in and collapses out. */
export function LockReason({ reason, testID }: { reason: string | null; testID?: string }) {
    return (
        <Presence show={reason !== null} kind="height">
            <Text role="caption" tone="warning" testID={testID}>
                {reason}
            </Text>
        </Presence>
    );
}
