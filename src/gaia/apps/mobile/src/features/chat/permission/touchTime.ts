// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GestureResponderEvent } from 'react-native';

interface TouchEvent {
    dispatchConfig?: { registrationName?: string };
    touchHistory?: { touchBank?: ({ startTimeStamp?: unknown } | undefined)[] };
    nativeEvent?: { identifier?: unknown; timestamp?: unknown; timeStamp?: unknown };
}

/** When a finger came down by the phone's own clock, which React Native shares with `performance.now()`; undefined when the event doesn't say. */
export function touchTime(e?: GestureResponderEvent): number | undefined {
    const { nativeEvent: native, touchHistory } = (e ?? {}) as TouchEvent;
    // The event's own finger, with others down too. A browser's own event spells its time timeStamp.
    const start = touchHistory?.touchBank?.[Number(native?.identifier)]?.startTimeStamp;
    const at = start ?? native?.timestamp ?? native?.timeStamp;
    return typeof at === 'number' ? at : undefined;
}

/** Whether `onPressIn` is a finger sliding back onto the button it came down on, which React Native reports again. */
export const slidBack = (e?: GestureResponderEvent): boolean => (e as TouchEvent | undefined)?.dispatchConfig?.registrationName === 'onResponderMove';

/** A touch's whole milliseconds may round past `performance.now()`'s fractions. */
const ROUNDING_MS = 1;

/** The longest an app may be too busy to hear of a touch: Android offers to close one after this long. */
export const TOUCH_LATE_MS = 5000;

export interface TouchWindow {
    now: number;
    /** When the card was first committed. */
    shown: number;
    /** When its wait ended. */
    due: number;
    /** The touch before this one. */
    last: number;
}

/**
 * Whether a touch began after the wait. `unknown` when it has no time, or one no touch on this card can have, so it is
 * from another clock: not a positive number, still to come, over TOUCH_LATE_MS old, from before the card appeared, or no
 * later than the touch before it. So a clock that runs behind can read as `early` for that long at most.
 */
export function touchBegan(at: number | undefined, { now, shown, due, last }: TouchWindow): 'after' | 'early' | 'unknown' {
    if (at === undefined || !Number.isFinite(at) || at <= 0) return 'unknown';
    if (at > now + ROUNDING_MS || now - at > TOUCH_LATE_MS || at < shown || at <= last) return 'unknown';
    return at >= due ? 'after' : 'early';
}
