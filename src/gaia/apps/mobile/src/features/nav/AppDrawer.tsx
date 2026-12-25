// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import { useDrawerStatus, type DrawerContentComponentProps } from 'expo-router/drawer';
import { usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { queryKeys, useActiveRuns } from '@/data';
import { ChatDrawerContent } from '@/features/chats/ChatDrawerContent';
import { drawerDiag } from '@/features/diagnostics/drawerDiag';
import { useComposerQueueStore } from '@/features/composer/composerQueue';
import { openSettings } from '@/features/settings/openSettings';
import { useDirection } from '@/i18n/useT';
import { setAppActivity } from '@/state/appActivity';
import { useChatStreamStore } from '@/state/chatStreams';
import { useNewChatReset } from '@/state/newChatReset';
import { useTheme, WindowPane } from '@/ui';

import { openLibrary } from './libraryEntry';
import { useIsPermanentDrawer } from './ScreenHeader';
import { activeMenuRoute, menuRouteNames, SKILLS_ENTRY } from './routes';
import { activeChatId, liveRunsFromKey, liveTurnsKey, openChat, openNewChat } from './navigation';

export function AppDrawer({ navigation, state }: DrawerContentComponentProps) {
    const router = useRouter();
    const pathname = usePathname();
    const queryClient = useQueryClient();
    const drawerStatus = useDrawerStatus();
    useEffect(() => {
        drawerDiag(drawerStatus === 'open' ? 'drawer-open' : 'drawer-closed');
        if (drawerStatus === 'open') void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    }, [drawerStatus, queryClient]);
    // Rotating into the permanent sidebar must not leave an overlay open for when it rotates back.
    const permanent = useIsPermanentDrawer();
    useEffect(() => {
        setAppActivity({ drawerOpen: drawerStatus === 'open' && !permanent });
        return () => setAppActivity({ drawerOpen: false });
    }, [drawerStatus, permanent]);
    useEffect(() => {
        if (permanent) navigation.closeDrawer();
    }, [permanent, navigation]);
    const turnsKey = useChatStreamStore((s) => liveTurnsKey(s.turns));
    const active = useActiveRuns().data;
    const live = useMemo(() => liveRunsFromKey(turnsKey, active), [turnsKey, active]);
    const queues = useComposerQueueStore((s) => s.byChat);
    const { colors } = useTheme();
    const { width } = useWindowDimensions();
    const rtl = useDirection() === 'rtl';
    const [drawerWidth, setDrawerWidth] = useState(width);
    const past = Math.max(0, width - drawerWidth);
    const onOpenRoute = useCallback(
        (route: string) => {
            if (route === 'documents') openLibrary(router);
            else if (route === SKILLS_ENTRY) openSettings('skills');
            else router.push(`/${route}`);
            navigation.closeDrawer();
        },
        [router, navigation],
    );
    const onSelect = useCallback(
        (id: string) => {
            openChat(router, id);
            navigation.closeDrawer();
        },
        [router, navigation],
    );
    const onNewChat = useCallback(() => {
        if (pathname === '/new') useNewChatReset.getState().request();
        openNewChat(router);
        navigation.closeDrawer();
    }, [router, navigation, pathname]);
    const onPcs = useCallback(() => {
        router.push('/pair/pcs');
        navigation.closeDrawer();
    }, [router, navigation]);
    const routeNames = useMemo(() => menuRouteNames(state.routeNames), [state.routeNames]);
    const onClose = useCallback(() => navigation.closeDrawer(), [navigation]);
    // The divider faces the main pane; navigation.ts clears the navigator's own, whose colour and side ignore our theme.
    return (
        <View
            testID="app-sidebar"
            onLayout={(e) => setDrawerWidth(e.nativeEvent.layout.width)}
            style={[{ flex: 1 }, permanent && { borderEndWidth: StyleSheet.hairlineWidth, borderEndColor: colors.border }]}
        >
            <WindowPane {...(rtl ? { left: past } : { right: past })}>
                <ChatDrawerContent
                    activeId={activeChatId(pathname)}
                    awake={permanent || drawerStatus === 'open'}
                    live={live}
                    queues={queues}
                    routeNames={routeNames}
                    activeRoute={activeMenuRoute(pathname)}
                    onOpenRoute={onOpenRoute}
                    onSelect={onSelect}
                    onNewChat={onNewChat}
                    onPcs={onPcs}
                    onClose={permanent ? undefined : onClose}
                />
            </WindowPane>
        </View>
    );
}
