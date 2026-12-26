// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';

import { translateDraw } from '@webui/i18n/registry';

import { NAV_ENTRIES } from '@/features/chats/navEntries';
import { menuRouteNames } from '@/features/nav/routes';
import { ScreenHeader } from '@/features/nav/ScreenHeader';
import { useT } from '@/i18n/useT';
import { NeedsPcPage, usePcMissing } from './NeedsPc';

/** A whole screen in place of one that needs the PC, with the menu button so the person can go elsewhere. */
export function NeedsPcScreen({ title }: { title?: string }) {
    return <NeedsPcPage header={<ScreenHeader title={title} />} />;
}

/** The screen's name as the menu shows it; a route with no menu entry or fixed name (a chat) has none. */
function useRouteTitle(routeName: string | undefined): string | undefined {
    const t = useT();
    if (!routeName) return undefined;
    const name = menuRouteNames([routeName])[0];
    if (name === 'logs') return translateDraw(t.locale, 'logs.title');
    const entry = NAV_ENTRIES.find((e) => e.route === name);
    return entry ? translateDraw(t.locale, entry.labelKey) : undefined;
}

/** Renders the screen, or `NeedsPcScreen` while no PC is connected; the drawer wraps every PC-only route in it. */
export function NeedsPcRoute({ children, routeName }: { children: ReactNode; routeName?: string }) {
    const title = useRouteTitle(routeName);
    return usePcMissing() ? <NeedsPcScreen title={title} /> : <>{children}</>;
}
