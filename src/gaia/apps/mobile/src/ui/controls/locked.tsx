// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';
import { Presence } from '../motion/Presence';
import { View } from 'react-native';
import { Lock } from '../icons';
import { Text } from '../text/Text';
import { Icon } from './Icon';

/** A control a setting holds fixed (an admin, a policy, the PC, a run mode): drawn with a lock, announced disabled, and a tap says why. */
export interface Locked {
    /** The setting's own lock sentence, the one its group's lock line shows. */
    reason: string;
}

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

/** The reason under a tapped locked control: a warning line whose height grows in and collapses out. */
export function LockReason({ reason, testID }: { reason: string | null; testID?: string }) {
    return (
        <Presence show={reason !== null} kind="height">
            {/* TalkBack only; iOS has the control's hint. */}
            <View accessibilityLiveRegion="polite">
                <Text role="caption" tone="warning" testID={testID}>
                    {reason}
                </Text>
            </View>
        </Presence>
    );
}
