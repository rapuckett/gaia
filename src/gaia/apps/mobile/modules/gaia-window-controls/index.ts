// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { requireOptionalNativeModule, type EventSubscription } from 'expo';
import { Platform } from 'react-native';

/** A part of the window the system covers, in points from the window's top left corner, whatever the language. */
export interface CoveredFrame {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface WindowControlsNative {
    /** What iOS last reported: the window controls, and also the status bar and any camera cutout. Empty before its first report and below iOS 27.1. */
    frames(): CoveredFrame[];
    addListener(event: 'onChange', listener: (event: { frames: CoveredFrame[] }) => void): EventSubscription;
}

const native = Platform.OS === 'ios' ? requireOptionalNativeModule<WindowControlsNative>('GaiaWindowControls') : null;

/** The covered parts of the window; null on Android, the web and builds made before the module. */
export function windowControls(): WindowControlsNative | null {
    return native;
}
