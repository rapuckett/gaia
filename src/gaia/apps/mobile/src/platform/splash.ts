// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';

/** However long the first screen takes, the splash never outlasts this. */
export const SPLASH_LIMIT_MS = 2_000;

/** Keeps the native splash up until `useSplashHandOver` lets it go; call before the first render. */
export function holdSplash(): void {
    SplashScreen.preventAutoHideAsync().catch((err: unknown) => console.warn('Could not hold the splash screen', err));
}

/** Lets the native splash go once the first real screen is drawn: the router would hide it over a root that still shows nothing. */
export function useSplashHandOver(ready: boolean): void {
    useEffect(() => {
        const limit = setTimeout(() => SplashScreen.hide(), SPLASH_LIMIT_MS);
        return () => clearTimeout(limit);
    }, []);
    useEffect(() => {
        if (!ready) return undefined;
        // The second frame after the commit can only run once the first was drawn.
        let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => SplashScreen.hide());
        });
        return () => cancelAnimationFrame(frame);
    }, [ready]);
}
