// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

/** Whether VoiceOver or TalkBack is running; `untilKnown` before the phone answers, and for good if it can't. */
export function useScreenReader(untilKnown: boolean): boolean {
    const [on, setOn] = useState(untilKnown);
    useEffect(() => {
        // react-native-web always answers yes.
        if (Platform.OS === 'web') return undefined;
        let heard = false;
        let gone = false;
        const sub = AccessibilityInfo.addEventListener('screenReaderChanged', (now) => {
            heard = true;
            setOn(now);
        });
        AccessibilityInfo.isScreenReaderEnabled()
            .then((now) => {
                if (!heard && !gone) setOn(now);
            })
            .catch((err: unknown) => console.warn("[accessibility] couldn't tell whether a screen reader is running", err));
        return () => {
            gone = true;
            sub?.remove();
        };
    }, []);
    return on;
}
