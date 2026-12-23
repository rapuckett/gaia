// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { EyesState } from '@webui/components/gaiaEyesSheet';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/** How long after the last key the eyes keep reading. */
export const READS_FOR_MS = 1500;
/** Below this much screen above the keyboard, the eyes step aside for the greeting and composer. */
export const MIN_ROOM_WITH_KEYBOARD = 420;

/** The eyes' expression on the start screen: amber while GAIA waits, reading while the user types, else the greeting. */
export function startEyesState({ reading, waiting }: { reading: boolean; waiting: boolean }): EyesState {
    if (waiting) return 'wait';
    return reading ? 'read' : 'happy';
}

/** True when the eyes fit: no keyboard, or enough screen left above it. */
export function eyesFit(windowHeight: number, keyboardHeight: number): boolean {
    return keyboardHeight === 0 || windowHeight - keyboardHeight >= MIN_ROOM_WITH_KEYBOARD;
}

/** True while `text` has changed within the last READS_FOR_MS and is not empty. */
export function useReadingAlong(text: string): boolean {
    const [reading, setReading] = useState(false);
    const seen = useRef(text);
    useEffect(() => {
        if (text === seen.current) return;
        seen.current = text;
        setReading(text !== '');
        const timer = setTimeout(() => setReading(false), READS_FOR_MS);
        return () => clearTimeout(timer);
    }, [text]);
    return reading;
}

/** The on-screen keyboard's height, 0 when hidden. */
export function useKeyboardHeight(): number {
    const [height, setHeight] = useState(0);
    useEffect(() => {
        const ios = Platform.OS === 'ios';
        const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
        const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setHeight(0));
        return () => {
            show.remove();
            hide.remove();
        };
    }, []);
    return height;
}
