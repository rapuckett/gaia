// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Platform } from 'react-native';

import { setCoveredFrames, type CoveredFrame } from '@/platform/windowControls';

/** The `?controls=x,y,width,height` of a page address, or null when absent or malformed. */
export function controlsParam(search: string): CoveredFrame | null {
    const parts = (new URLSearchParams(search).get('controls') ?? '').split(',').map((part) => (part.trim() ? Number(part) : NaN));
    if (parts.length !== 4 || !parts.every(Number.isFinite)) return null;
    const [x, y, width, height] = parts as [number, number, number, number];
    return { x, y, width, height };
}

// Stands in for an iPad's window controls in the web gallery's screenshots: development builds only.
if (Platform.OS === 'web' && __DEV__ && typeof window !== 'undefined') {
    const frame = controlsParam(window.location.search);
    if (frame) setCoveredFrames([frame]);
}
