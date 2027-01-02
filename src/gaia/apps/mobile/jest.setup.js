// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/* global jest */

// RN's preset makes this clock a mock, which keeps a record of each of React's millions of readings until the file ends: the same clock, unrecorded.
const readClock = globalThis.performance?.now?.getMockImplementation?.();
if (readClock) globalThis.performance.now = readClock;

// Native-only modules that `@/ui` imports and Jest can't load; a test that needs one's behavior mocks it itself.
jest.mock('react-native-keyboard-controller', () => jest.requireActual('react-native-keyboard-controller/jest'));
jest.mock('react-native-gesture-handler', () => ({
    GestureHandlerRootView: ({ children }) => children,
    GestureDetector: ({ children }) => children,
    usePanGesture: () => ({}),
}));
jest.mock('react-native-reanimated', () => {
    const { View } = require('react-native');
    const fade = { duration: () => fade, reduceMotion: () => fade };
    return {
        __esModule: true,
        default: { View, createAnimatedComponent: (component) => component },
        FadeIn: fade,
        FadeOut: fade,
        LayoutAnimationConfig: ({ children }) => children,
        ReduceMotion: { Never: 'never', System: 'system' },
        Easing: { bezier: () => undefined, inOut: () => undefined, ease: undefined },
        cancelAnimation: () => undefined,
        // A layout transition is a builder whose settings the tests read back.
        LinearTransition: {
            duration(ms) { return { ...this, ms }; },
            easing() { return this; },
        },
        useAnimatedProps: () => ({}),
        useAnimatedStyle: () => ({}),
        useReducedMotion: () => true,
        // Stable across renders, as the real one is.
        useSharedValue: (value) => require('react').useRef({ value, set(next) { this.value = next; } }).current,
        withRepeat: (value) => value,
        withSequence: (value) => value,
        withDelay: (ms, value) => value,
        withTiming: (value) => value,
    };
});
// The package's ESM entry is .mjs, which Babel doesn't transform; icons render as nothing.
jest.mock('lucide-react-native', () => new Proxy({ __esModule: true }, { get: (target, name) => (name in target ? target[name] : () => null) }));
// Its player is a native shared object; playPcAudio.test.ts mocks the behavior it checks.
jest.mock('expo-audio', () => ({ createAudioPlayer: jest.fn(), setAudioModeAsync: jest.fn(() => Promise.resolve()) }));
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

// RN's Jest mock reports a 2x text size; tests run at the default size unless one sets its own. (The web build has no such mock.)
const { Dimensions, Platform } = require('react-native');
if (Platform.OS !== 'web') {
    Dimensions.set({ window: { ...Dimensions.get('window'), fontScale: 1 }, screen: { ...Dimensions.get('screen'), fontScale: 1 } });
}

// Nothing is laid out in Jest, and an approval waits until its preview is: answer as a phone would, at once and at the top. A test
// that sends its own layout events overrides this; `globalThis.holdPreviewLayout = true` leaves the preview unmeasured.
jest.mock('./src/features/chat/permission/Measured', () => {
    const { createElement, useLayoutEffect } = require('react');
    const actual = jest.requireActual('./src/features/chat/permission/Measured');
    return {
        ...actual,
        // A part that is waited for counts as laid out at the top too.
        get UNPLACED() {
            return globalThis.holdPreviewLayout ? actual.UNPLACED : undefined;
        },
        Measured: (props) => {
            const { onMeasured } = props;
            useLayoutEffect(() => {
                if (!globalThis.holdPreviewLayout) onMeasured({ y: 0, height: 0 });
                // eslint-disable-next-line react-hooks/exhaustive-deps
            }, []);
            return createElement(actual.Measured, props);
        },
    };
});

// No screen draws in Jest: what React commits counts as drawn at once. drawnFrame's own tests and those of a late frame mock it themselves.
jest.mock('./src/platform/drawnFrame', () => ({
    onDrawnFrame: (drawn) => {
        drawn();
        return () => {};
    },
}));

// Nor does the card fade in: useEntered's own test does without this.
jest.mock('./src/features/chat/permission/useEntered', () => ({ CARD_FADE_MS: 300, useEntered: () => true }));

// A query's cache timer (5 min after its screen unmounts) must not hold Jest open; a run of a few suites is in band.
const { timeoutManager } = require('@tanstack/react-query');
const unref = (timer) => {
    timer?.unref?.();
    return timer;
};
timeoutManager.setTimeoutProvider({
    setTimeout: (callback, delay) => unref(setTimeout(callback, delay)),
    clearTimeout: (timer) => clearTimeout(timer),
    setInterval: (callback, delay) => unref(setInterval(callback, delay)),
    clearInterval: (timer) => clearInterval(timer),
});
