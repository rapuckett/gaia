// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import { useSessionSync, useSessions } from '@/data';
import { useLastChatStore } from '@/state/lastChat';
import { usePcReach } from '@/state/pcReach';
import { useRouteNoticeStore } from '@/state/routeNotice';
import { useStartupHoldStore } from '@/state/startupHold';

import { chatFromLink, chatToRestore } from './launch';
import { activeChatId, openChat } from './navigation';
import { useQuickActionRouting } from './quickActions';
import { RouteMemory } from './settingsReturn';

/**
 * The app's routing on top of the file routes: reopens the last chat at launch while the start screen is still up, never after, opens the
 * chat a `?session=` link names, opens the app icon's New chat, remembers the open chat, and keeps the list fresh.
 */
export function RoutingEffects() {
    const router = useRouter();
    const pathname = usePathname();
    const { session: linked } = useGlobalSearchParams<{ session?: string }>();
    const sessionsRead = useSessions();
    const sessions = sessionsRead.data?.sessions;
    const startUp = useStartupHoldStore((s) => s.up);
    const answered = usePcReach() === 'answered';
    const { loaded, lastChatId, choseNewChat, hasNewChatDraft, load, remember, markNewChatChosen } = useLastChatStore();
    const settled = useRef(false);
    const appShown = useRef(false);

    useEffect(() => {
        void load();
    }, [load]);

    useSessionSync(useCallback((id: string) => openChat(router, id), [router]));
    useQuickActionRouting(router);

    useEffect(() => {
        const open = activeChatId(pathname);
        if (open) remember(open);
        else if (pathname === '/new') {
            remember(null);
            markNewChatChosen();
        }
    }, [pathname, remember, markNewChatChosen]);

    // The start screen waits for the list, so a PC that answered in time gets the last chat back.
    const mayRestore = startUp && answered && !linked && pathname === '/' && !choseNewChat && !hasNewChatDraft && (!loaded || lastChatId !== null);
    const waitsForList = mayRestore && !sessions && !sessionsRead.isError;
    useLayoutEffect(() => {
        useStartupHoldStore.setState({ chat: waitsForList });
        return () => useStartupHoldStore.setState({ chat: false });
    }, [waitsForList]);

    useEffect(() => {
        if (!startUp) appShown.current = true;
        if (settled.current || !loaded || !sessions) return;
        settled.current = true;
        if (linked) {
            const id = chatFromLink(linked, sessions);
            if (id) openChat(router, id);
            else {
                useRouteNoticeStore.getState().show('mobileApp.chat.notFound');
                router.replace('/');
            }
            return;
        }
        // Once the app has shown, the person stays where they are; only a link they opened may still move them.
        if (appShown.current) return;
        const id = chatToRestore({ lastChatId, sessions, choseNewChat, hasNewChatDraft, pathname });
        if (id) openChat(router, id);
    }, [startUp, loaded, sessions, linked, lastChatId, choseNewChat, hasNewChatDraft, pathname, router]);

    return <RouteMemory />;
}
