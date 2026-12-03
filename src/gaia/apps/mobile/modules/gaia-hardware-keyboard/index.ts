// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { requireOptionalNativeModule, type EventSubscription } from 'expo';
import { Platform } from 'react-native';

/** A navigation key from a hardware keyboard. iOS also sends Command-Up and Command-Down as home and end. */
export type HardwareKey = 'up' | 'down' | 'home' | 'end' | 'enter' | 'space';

export interface HardwareKeyboardNative {
    /** A physical keyboard is attached now. */
    isAttached(): boolean;
    /** While on, the named keys go to `onKey`; on Android they are also kept from the views, unless a text field has focus. */
    setCapturing(on: boolean): void;
    addListener(event: 'onChange', listener: (event: { attached: boolean }) => void): EventSubscription;
    addListener(event: 'onKey', listener: (event: { key: HardwareKey }) => void): EventSubscription;
}

const native = Platform.OS === 'ios' || Platform.OS === 'android' ? requireOptionalNativeModule<HardwareKeyboardNative>('GaiaHardwareKeyboard') : null;

/** The hardware keyboard; null on the web and in builds made before the module, which act as if none were attached. */
export function hardwareKeyboard(): HardwareKeyboardNative | null {
    return native;
}
