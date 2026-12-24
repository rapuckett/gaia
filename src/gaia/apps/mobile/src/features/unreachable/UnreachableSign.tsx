// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { useT } from '@/i18n/useT';
import { usePcReachStore } from '@/state/pcReach';
import { useUnreachableSignStore } from '@/state/unreachableSign';
import { IconButton, Icon, Presence, Pressable, PRESSABLE_MIN_SIZE, Row, Stack, Text, useMotion } from '@/ui';
import { TriangleAlert } from '@/ui/icons';

import { CollapsingLine } from './CollapsingLine';
import { usePcName } from './usePcName';

const FADE_MARGIN_MS = 30;
const SLOT = { minWidth: PRESSABLE_MIN_SIZE, minHeight: PRESSABLE_MIN_SIZE } as const;

function onPress() {
    // The sign outlasts a short outage: a tap once the PC is back ends it, as there is nothing left to explain.
    const back = usePcReachStore.getState().reach === 'answered';
    useUnreachableSignStore.setState(back ? { shown: false } : { open: true });
}

function HeaderSign() {
    const t = useT();
    const pc = usePcName();
    return <IconButton icon={TriangleAlert} tone="warning" label={t('mobileApp.unreachable.a11yButton', { pc })} onPress={onPress} testID="unreachable-sign" />;
}

/** The same triangle for a header that gives it another button's place. */
export const UnreachableSignButton = HeaderSign;

/** The amber triangle at the start of a header's end buttons while the PC can't be reached; nothing, not even its space, otherwise. */
export function UnreachableSign() {
    const shown = useUnreachableSignStore((s) => s.shown);
    const { duration } = useMotion().exit('fade');
    const [held, setHeld] = useState(shown);
    if (shown && !held) setHeld(true);
    useEffect(() => {
        if (shown) return undefined;
        const gone = setTimeout(() => setHeld(false), duration + FADE_MARGIN_MS);
        return () => clearTimeout(gone);
    }, [shown, duration]);
    if (!held) return null;
    // Its place is given up only once it has faded, so the title never widens underneath it.
    return (
        <View style={SLOT} testID="unreachable-slot">
            <Presence show={shown}>
                <HeaderSign />
            </Presence>
        </View>
    );
}

function DrawerSign() {
    const t = useT();
    const pc = usePcName();
    return (
        <Pressable accessibilityLabel={t('mobileApp.unreachable.a11yButton', { pc })} onPress={onPress} minSize={44} testID="unreachable-drawer-sign">
            <Stack paddingX="lg" minHeight={44} justify="center">
                <Row gap="sm">
                    <View style={{ flexShrink: 1, minWidth: 0 }}>
                        <Text role="label" tone="secondary" numberOfLines={1}>{pc}</Text>
                    </View>
                    <Icon icon={TriangleAlert} size="sm" tone="warning" />
                    <Text role="label" tone="warning" numberOfLines={1}>{t('mobileApp.unreachable.short')}</Text>
                </Row>
            </Stack>
        </Pressable>
    );
}

/** The drawer's line under its header: the PC's name and "Can't reach". */
export function UnreachableDrawerLine() {
    const shown = useUnreachableSignStore((s) => s.shown);
    return (
        <CollapsingLine show={shown}>
            <DrawerSign />
        </CollapsingLine>
    );
}
