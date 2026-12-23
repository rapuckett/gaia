// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { usePathname } from 'expo-router';
import { useEffect } from 'react';

// The drawer's back goes to its start screen, so Settings remembers the screen it was opened from.
let outside: string | null = null;

/** Remembers the last screen outside Settings; render once under the navigator. */
export function RouteMemory() {
    const pathname = usePathname();
    useEffect(() => {
        if (pathname !== '/settings' && !pathname.startsWith('/settings/')) outside = pathname;
    }, [pathname]);
    return null;
}

/** Leaves Settings for the screen it was opened from (the same chat, still mounted and scrolled), else one step back. */
export function leaveSettings(router: { navigate(href: string): void; back(): void; canGoBack(): boolean; replace(href: string): void }): void {
    if (outside) router.navigate(outside);
    else if (router.canGoBack()) router.back();
    else router.replace('/');
}
