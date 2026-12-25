// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Slot, usePathname } from 'expo-router';
import { Drawer } from 'expo-router/drawer';
import { createContext, useContext, type ReactNode } from 'react';
import { Platform, useWindowDimensions } from 'react-native';

import { devGalleryEnabled } from '@/features/dev/devGallery';
import { useDirection, useT } from '@/i18n/useT';
import { useConnectionStore } from '@/state/connection';
import { useInDemo } from '@/state/demo';
import { PairingRoute } from '@/features/demo/PairingRoute';
import { NeedsPcRoute } from '@/features/pairing/NeedsPcRoute';
import { WindowPane } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';

import { AppDrawer } from './AppDrawer';
import { useIsPermanentDrawer } from './ScreenHeader';
import { drawerScreenOptions, FULL_SCREEN_ROUTES, fullScreenOptions, PERMANENT_DRAWER_WIDTH } from './navigation';
import { PAIRING_ROUTES, PC_ROUTES, ROUTES } from './routes';
import { AppErrorBoundary } from '@/features/errors/AppErrorBoundary';

const DrawerPresent = createContext(true);

/** False while the app shows no drawer (no PC paired, and not in the demo), so a header draws no menu button. */
export function useDrawerPresent(): boolean {
    return useContext(DrawerPresent);
}

/**
 * The app's navigator. With no PC paired every menu destination is out of reach, so the screens render
 * with no drawer at any width, as on the welcome screen; pairing a PC brings the drawer in, and unpairing
 * the last one removes it, open or not. The demo has the drawer too, on its own client, and its
 * pairing routes leave it. `/dev/*` scenes keep the drawer wherever the gallery is enabled (dev builds, a web export with the gallery flag, a native gallery build).
 */
export function AppNavigator() {
    const paired = useConnectionStore((s) => s.connection !== null);
    const demo = useInDemo();
    const route = usePathname();
    const { width } = useWindowDimensions();
    const largeText = useLargeText();
    const t = useT();
    const dir = useDirection();
    const webRtl = Platform.OS === 'web' && dir === 'rtl';
    const drawer = paired || demo || (route.startsWith('/dev/') && devGalleryEnabled());

    if (!drawer) {
        return (
            <DrawerPresent.Provider value={false}>
                <Slot />
            </DrawerPresent.Provider>
        );
    }
    return (
        <Drawer
            drawerContent={(props) => (
                <AppErrorBoundary variant="compact">
                    <AppDrawer {...props} />
                </AppErrorBoundary>
            )}
            backBehavior="initialRoute"
            screenLayout={routeLayout}
            screenOptions={{ ...drawerScreenOptions({ width, largeText, webRtl }), overlayAccessibilityLabel: t('mobileApp.nav.closeDrawer') }}
        >
            {ROUTES.map((name) => (
                <Drawer.Screen
                    key={name}
                    name={name}
                    options={FULL_SCREEN_ROUTES.includes(name) ? fullScreenOptions(webRtl) : undefined}
                />
            ))}
        </Drawer>
    );
}

/** The screens' part of the window, beside the sidebar where it is always shown. */
function MainPane({ children, fullScreen }: { children: ReactNode; fullScreen: boolean }) {
    const beside = useIsPermanentDrawer() && !fullScreen ? PERMANENT_DRAWER_WIDTH : 0;
    const rtl = useDirection() === 'rtl';
    return <WindowPane {...(rtl ? { right: beside } : { left: beside })}>{children}</WindowPane>;
}

function routeLayout(props: { children: ReactNode; route: { name: string } }) {
    return <MainPane fullScreen={FULL_SCREEN_ROUTES.includes(props.route.name)}>{routeContent(props)}</MainPane>;
}

function routeContent({ children, route }: { children: ReactNode; route: { name: string } }) {
    if (PAIRING_ROUTES.includes(route.name)) return <PairingRoute list={route.name === 'pair/pcs'}>{children}</PairingRoute>;
    return PC_ROUTES.includes(route.name) ? <NeedsPcRoute routeName={route.name}>{children}</NeedsPcRoute> : <>{children}</>;
}
