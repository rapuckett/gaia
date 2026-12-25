// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useGlobalSearchParams, usePathname, type Href } from 'expo-router';
import { useEffect } from 'react';

import { activeChatId } from './navigation';

// The drawer's back goes to its start screen, so Settings remembers the screen it was opened from.
let outside: Href | null = null;
let within = false;

/** Whether the screen showing now is part of Settings. */
export const inSettings = () => within;

export function forgetSettingsReturn(): void {
    outside = null;
    within = false;
}

/** Remembers the last screen outside Settings; render once under the navigator. */
export function RouteMemory() {
    const pathname = usePathname();
    const params = useGlobalSearchParams();
    useEffect(() => {
        within = pathname === '/settings' || pathname.startsWith('/settings/');
        if (within) return;
        // The query (documents' chat, a preview's file) is not in the path; a chat's id already is.
        const query = { ...params };
        if (activeChatId(pathname)) delete query.id;
        outside = { pathname, params: query } as Href;
    }, [pathname, params]);
    return null;
}

/** Leaves Settings for the screen it was opened from (the same chat, still mounted and scrolled), else one step back. */
export function leaveSettings(router: { navigate(href: Href): void; back(): void; canGoBack(): boolean; replace(href: string): void }): void {
    if (outside) router.navigate(outside);
    else if (router.canGoBack()) router.back();
    else router.replace('/');
}
