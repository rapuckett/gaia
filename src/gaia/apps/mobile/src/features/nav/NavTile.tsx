// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';

import { Icon, Pressable, Text, useTheme } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import type { LucideIcon } from '@/ui/icons';

/** Windows shorter than this (an iPhone SE) get the drawer's compact layout. */
export const COMPACT_HEIGHT = 700;
export const NAV_TILE_HEIGHT = 44;

export function useCompactHeight(): boolean {
    return useWindowDimensions().height < COMPACT_HEIGHT;
}

export interface NavTileProps {
    label: string;
    icon: LucideIcon;
    active?: boolean;
    onPress: () => void;
    /** Spoken instead of the label, e.g. with an unread count. */
    accessibilityLabel?: string;
    /** Shown after the label, e.g. a count badge. */
    trailing?: ReactNode;
    testID?: string;
}

/** A drawer destination as a half-width tile: icon and a label that may wrap to two lines. */
export function NavTile({ label, icon, active = false, onPress, accessibilityLabel, trailing, testID }: NavTileProps) {
    const { colors } = useTheme();
    return (
        <Pressable onPress={onPress} accessibilityLabel={accessibilityLabel ?? label} aria-selected={active} minSize={NAV_TILE_HEIGHT} testID={testID}>
            <View
                style={{
                    minHeight: NAV_TILE_HEIGHT,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 8,
                    backgroundColor: active ? colors.bgActive : 'transparent',
                }}
            >
                <Icon icon={icon} size="sm" tone="secondary" />
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text role="ui" weight={active ? 'semibold' : 'medium'} numberOfLines={2} maxScale={TITLE_MAX_FONT_SCALE}>
                        {label}
                    </Text>
                </View>
                {trailing ? <View style={{ flexShrink: 0 }}>{trailing}</View> : null}
            </View>
        </Pressable>
    );
}

/** Lays tiles two to a row; an odd last tile leaves its neighbor empty so widths stay equal. */
export function NavTileGrid({ children, testID }: { children: ReactNode[]; testID?: string }) {
    const tiles = children.filter(Boolean);
    const rows: ReactNode[][] = [];
    for (let i = 0; i < tiles.length; i += 2) rows.push(tiles.slice(i, i + 2));
    return (
        <View testID={testID} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
            {rows.map((row, i) => (
                <View key={i} testID={testID ? `${testID}-row` : undefined} style={{ flexDirection: 'row', gap: 4 }}>
                    {row.map((tile, j) => (
                        <View key={j} style={{ flex: 1, minWidth: 0 }}>{tile}</View>
                    ))}
                    {row.length === 1 ? <View style={{ flex: 1 }} /> : null}
                </View>
            ))}
        </View>
    );
}
