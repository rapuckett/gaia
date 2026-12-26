// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { Icon, Pressable, Row, Text, useSheetScroll, useTheme, type Tone } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';
import { ChevronDown, ChevronRight } from '@/ui/icons';

import { useSessionPanelStore, type PanelSectionId } from './panelStore';

export interface PanelSectionProps {
    id: PanelSectionId;
    title: string;
    /** One line at the end of the header, shown open or closed, as the desktop panel does. */
    summary?: string | null;
    summaryTone?: Tone;
    /** A hairline above the section; the first section and the Details group go without. */
    divider?: boolean;
    children: ReactNode;
}

/**
 * A collapsible section of the session panel, shaped like the desktop's: a small muted title, the chevron after it,
 * the summary at the far end. The body mounts only while open, so a collapsed section fetches nothing.
 */
export function PanelSection({ id, title, summary, summaryTone = 'muted', divider = true, children }: PanelSectionProps) {
    const { colors, space } = useTheme();
    const open = useSessionPanelStore((s) => s.sections[id]);
    const setSection = useSessionPanelStore((s) => s.setSection);
    const request = useSessionPanelStore((s) => (s.scrollRequest?.id === id ? s.scrollRequest.seq : 0));
    const bodyHeight = useSessionPanelStore((s) => (s.scrollRequest?.id === id ? s.bodyHeight : 0));
    const sheet = useSheetScroll();
    const box = useRef<ComponentRef<typeof View>>(null);
    const laidOut = useRef(false);
    // The sections above load after the panel opens and push this one down: follow it until the user takes over.
    const follow = useCallback(() => {
        if (request && laidOut.current && sheet) sheet.scrollTo(box.current);
    }, [request, sheet]);
    useEffect(() => follow(), [follow, bodyHeight]);
    const onLayout = useCallback(
        (e: LayoutChangeEvent) => {
            laidOut.current = e.nativeEvent.layout.height > 0;
            follow();
        },
        [follow],
    );
    return (
        <View
            ref={box}
            collapsable={false}
            onLayout={onLayout}
            testID={`panel-section-${id}`}
            style={divider ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderLight, paddingTop: space.xs } : undefined}
        >
            <Pressable
                onPress={() => setSection(id, !open)}
                accessibilityLabel={title}
                accessibilityValue={summary ? { text: summary } : undefined}
                aria-expanded={open}
                minSize={48}
                testID={`panel-section-${id}-toggle`}
            >
                <Row gap="sm">
                    <Text role="label" weight="medium" tone="muted" dir="auto" maxScale={TITLE_MAX_FONT_SCALE}>
                        {title}
                    </Text>
                    <Icon icon={open ? ChevronDown : ChevronRight} size="sm" tone="muted" />
                    <View style={{ flex: 1 }} />
                    {summary ? (
                        <Text role="caption" tone={summaryTone} numberOfLines={1}>
                            {summary}
                        </Text>
                    ) : null}
                </Row>
            </Pressable>
            {open ? <View style={{ paddingTop: space.xs, paddingBottom: space.md }}>{children}</View> : null}
        </View>
    );
}
