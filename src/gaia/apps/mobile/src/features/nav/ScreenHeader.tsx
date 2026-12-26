// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import type { DrawerNavigationProp } from 'expo-router/drawer';
import { useNavigation } from 'expo-router';
import { useWindowDimensions } from 'react-native';

import { useT } from '@/i18n/useT';
import { HeaderRow, HeaderTag, IconButton, Row, Spacer, Stack, Text, useHeaderTag } from '@/ui';
import { useLargeText } from '@/ui/theme/a11y';
import { Menu } from '@/ui/icons';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { UnreachableSign } from '@/features/unreachable/UnreachableSign';

import { useDrawerPresent } from './AppNavigator';
import { PERMANENT_DRAWER_MIN_WIDTH } from './navigation';

export function useIsPermanentDrawer(): boolean {
    return useWindowDimensions().width >= PERMANENT_DRAWER_MIN_WIDTH;
}

/**
 * The page header: the hamburger that opens the chat drawer (hidden while it is permanent), then the title.
 * `titleNode` replaces the title text; `end` holds actions at the reading end.
 * At large text sizes the title gets a line of its own under the buttons, up to two lines.
 */
export function ScreenHeader({ title, titleNode, end, signInEnd = false, endInTitle = false }: { title?: string; titleNode?: ReactNode; end?: ReactNode; /** `end` shows the unreachable sign itself. */ signInEnd?: boolean; /** `titleNode` holds the end buttons and the sign too. Not used at large text sizes. */ endInTitle?: boolean }) {
    const t = useT();
    const navigation = useNavigation<DrawerNavigationProp<Record<string, object | undefined>>>();
    const permanent = useIsPermanentDrawer();
    const drawerPresent = useDrawerPresent();
    const largeText = useLargeText();
    const tag = useHeaderTag();
    const menu = permanent || !drawerPresent ? null : <IconButton icon={Menu} variant="raised" label={t('sidebar.open')} onPress={() => navigation.openDrawer()} />;
    const signShown = useUnreachableSignStore((s) => s.shown);
    const trailing = (
        <Row>
            {signInEnd ? null : <UnreachableSign />}
            {end}
        </Row>
    );
    const titleText = title ? <Text role="title" weight="semibold" numberOfLines={1} largeLines={2}>{title}</Text> : null;
    if (largeText && (titleNode || titleText)) {
        return (
            <Stack paddingX="lg" paddingY="sm" gap="xs" accessibilityRole="header">
                {menu || tag || end || signShown ? (
                    <HeaderRow role={false}>
                        {menu}
                        <HeaderTag />
                        <Spacer />
                        {trailing}
                    </HeaderRow>
                ) : null}
                {titleNode ?? titleText}
            </Stack>
        );
    }
    return (
        <Stack paddingX="lg" paddingY="sm">
            <HeaderRow>
                {menu}
                <HeaderTag />
                {titleNode ? (
                    <Stack flex={1}>{titleNode}</Stack>
                ) : title ? (
                    <Stack flex={1}>{titleText}</Stack>
                ) : (
                    <Stack flex={1} />
                )}
                {endInTitle ? null : trailing}
            </HeaderRow>
        </Stack>
    );
}
