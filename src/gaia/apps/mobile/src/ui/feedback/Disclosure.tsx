// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Icon } from '../controls/Icon';
import { Pressable } from '../controls/Pressable';
import { ChevronDown, ChevronRight } from '../icons';
import { Row, Stack } from '../layout/layout';
import { FirstLine } from '../text/FirstLine';
import { TITLE_MAX_FONT_SCALE } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from '../text/Text';

export interface DisclosureProps {
    title: string;
    open: boolean;
    onToggle: () => void;
    children?: ReactNode;
    /** Icon slot before the title; mirrors in Arabic. */
    leading?: ReactNode;
    trailing?: ReactNode;
    /** A line under the title, as the desktop's settings groups show. */
    hint?: string | null;
    /** A failure reason under the title: danger-toned, at most two lines. */
    hintDanger?: boolean;
    /** Replaces the title as the header's spoken label. */
    accessibilityLabel?: string;
    /** A count pill at the end of the header. */
    count?: number;
    /** The desktop's settings group: a bordered box on the primary surface. */
    boxed?: boolean;
    testID?: string;
    /** Goes on the header press target, so a device flow can tap the toggle. */
    headerTestID?: string;
    /** Caps how far the title and hint grow with the system text size. */
    maxScale?: number;
}

export function Disclosure({ title, open, onToggle, children, leading, trailing, hint, hintDanger, accessibilityLabel, count, boxed, testID, headerTestID, maxScale }: DisclosureProps) {
    const { colors, radius, space } = useTheme();
    // A boxed section's title caps as titles do, so a long word in it is not split.
    const titleCap = maxScale ?? (boxed ? TITLE_MAX_FONT_SCALE : undefined);
    const header = (
        <Pressable onPress={onToggle} accessibilityLabel={accessibilityLabel ?? title} aria-expanded={open} testID={headerTestID}>
            <View style={boxed ? { paddingHorizontal: space.md, paddingVertical: space.sm } : { paddingVertical: space.sm }}>
                <Row gap="sm" align="start">
                    <FirstLine role="ui" maxScale={titleCap}>
                        <Icon icon={open ? ChevronDown : ChevronRight} size="sm" tone="secondary" />
                    </FirstLine>
                    {leading ? <FirstLine role="ui" maxScale={titleCap}>{leading}</FirstLine> : null}
                    <Stack flex={1} gap="xs">
                        <Text role="ui" weight="semibold" dir="auto" maxScale={titleCap}>
                            {title}
                        </Text>
                        {hint ? (
                            <Text role={hintDanger ? 'caption' : 'label'} tone={hintDanger ? 'danger' : 'secondary'} dir={hintDanger ? 'auto' : undefined} numberOfLines={hintDanger ? 2 : undefined} maxScale={maxScale}>
                                {hint}
                            </Text>
                        ) : null}
                    </Stack>
                    {trailing ? <FirstLine role="ui" maxScale={titleCap}>{trailing}</FirstLine> : null}
                    {count !== undefined ? (
                        <FirstLine role="ui" maxScale={titleCap}>
                        <View style={{ backgroundColor: colors.bgHover, borderRadius: radius.full, paddingHorizontal: 7, minWidth: 22 }}>
                            <Text role="caption" tone="secondary" align="center">
                                {String(count)}
                            </Text>
                        </View>
                        </FirstLine>
                    ) : null}
                </Row>
            </View>
        </Pressable>
    );
    if (boxed) {
        return (
            <View
                testID={testID}
                style={{ backgroundColor: colors.bgPrimary, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderLight }}
            >
                {header}
                {open ? <View style={{ paddingHorizontal: space.md, paddingBottom: space.sm, gap: space.sm }}>{children}</View> : null}
            </View>
        );
    }
    return (
        <View testID={testID}>
            {header}
            {open ? <View style={{ paddingStart: space.xl, paddingBottom: space.sm }}>{children}</View> : null}
        </View>
    );
}
