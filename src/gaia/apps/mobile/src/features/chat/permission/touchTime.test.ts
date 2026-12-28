// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { GestureResponderEvent } from 'react-native';

import { slidBack, touchTime } from './touchTime';

const event = (e: object) => e as GestureResponderEvent;

it("a touch's time is when its own finger came down, not when this event was sent or another finger did", () => {
    const touchHistory = { touchBank: [{ startTimeStamp: 50 }, { startTimeStamp: 100 }] };
    expect(touchTime(event({ touchHistory, nativeEvent: { identifier: 1, timestamp: 900 } }))).toBe(100);
    expect(touchTime(event({ touchHistory, nativeEvent: { identifier: 0, timestamp: 900 } }))).toBe(50);
});

it("without that it is the event's own time, spelled either way, and nothing when it has none", () => {
    expect(touchTime(event({ touchHistory: { touchBank: [] }, nativeEvent: { identifier: 1, timestamp: 900 } }))).toBe(900);
    expect(touchTime(event({ nativeEvent: { timeStamp: 900 } }))).toBe(900);
    expect(touchTime(event({ nativeEvent: { timestamp: '900' } }))).toBeUndefined();
    expect(touchTime(event({ nativeEvent: {} }))).toBeUndefined();
    expect(touchTime()).toBeUndefined();
});

it('a press reported by a move is a finger that slid back; one reported by a touch down is not', () => {
    expect(slidBack(event({ dispatchConfig: { registrationName: 'onResponderMove' } }))).toBe(true);
    expect(slidBack(event({ dispatchConfig: { registrationName: 'onResponderGrant' } }))).toBe(false);
    expect(slidBack(event({}))).toBe(false);
    expect(slidBack()).toBe(false);
});
