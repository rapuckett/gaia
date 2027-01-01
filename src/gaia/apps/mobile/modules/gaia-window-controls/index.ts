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

/** The window's safe area once its corners are allowed for, in points. */
export interface CornerInsets {
    top: number;
    left: number;
    right: number;
    /** From the window's top to where a full-width row is clear of both top corners. */
    below: number;
}

export interface WindowReport {
    /** The window controls, and also the status bar and any camera cutout; null from a system that doesn't say (below iOS 27.1). */
    frames: CoveredFrame[] | null;
    /** Only from iPadOS 26.0 to 27.0, on an iPad. */
    corners: CornerInsets | null;
    /** An iPad whose window isn't measured yet; never an iPhone or a Mac. */
    expected: boolean;
}

export interface WindowControlsNative {
    report(): WindowReport;
    addListener(event: 'onWindowControlsChange', listener: (event: WindowReport) => void): EventSubscription;
}

const native = Platform.OS === 'ios' ? requireOptionalNativeModule<WindowControlsNative>('GaiaWindowControls') : null;

/** The covered parts of the window; null on Android, the web and builds made before the module. */
export function windowControls(): WindowControlsNative | null {
    return native;
}
