// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { KeyboardAvoidingView, KeyboardAwareScrollView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDirection } from '@/i18n/useT';
import { useTheme } from '../theme/ThemeProvider';
import { contentWidth, space } from '../tokens/space';
import { ClearOfControls, PushedDown } from '../layout/ClearOfControls';
import { HeaderTag, useHeaderTag } from '../layout/HeaderTag';
import { useScrollEdges } from '../layout/useScrollEdges';
import { EasedFade } from '../layout/VScrollFade';
import { ScreenBannerSlot, useScreenBanner } from './ScreenBanner';

export type ScreenWidth = 'reading' | 'flow' | 'full';

export type ScreenEdge = 'top' | 'bottom' | 'start' | 'end';

export interface ScreenProps {
    children?: ReactNode;
    edges?: ScreenEdge[];
    keyboard?: 'avoid' | 'none';
    /** With `keyboard="avoid"` and `scroll`: the space kept between the focused field and the keyboard, so a button under it stays visible. */
    keyboardOffset?: number;
    scroll?: boolean;
    /** The scrolling body, for a screen that scrolls a child into view. */
    scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
    /** The scrolling body's testID, so a dev shot can scroll it. */
    scrollTestID?: string;
    /** With `scroll`: pulling the body down calls it; `refreshing` shows the spinner. */
    onRefresh?: () => void;
    refreshing?: boolean;
    /** Unset, the app's header tag still shows at the top, when there is one. */
    header?: ReactNode;
    /** Shown above `header`. Unset uses the app's banner (`ScreenBannerProvider`); `null` shows none. */
    banner?: ReactNode | null;
    footer?: ReactNode;
    /** Told the height the body and the footer share, whatever is in them. */
    onRoom?(height: number): void;
    /** The footer spans the full width, with no gutter; its content pads itself. */
    footerBleed?: boolean;
    /** A hairline above the footer, as the desktop setup bar has. */
    footerDivider?: boolean;
    /** The content column's cap on wide screens: reading (680), flow (560) or full (none). */
    width?: ScreenWidth;
    background?: 'primary' | 'secondary' | 'recessed';
    /** Drawn behind everything else, edge to edge. */
    backdrop?: ReactNode;
    /** With `scroll`: content fades where it passes under an edge of the screen. */
    fades?: boolean;
    testID?: string;
}

const ALL: ScreenEdge[] = ['top', 'bottom', 'start', 'end'];

export function Screen({
    children,
    edges = ALL,
    keyboard = 'none',
    keyboardOffset = 16,
    scroll,
    scrollRef,
    scrollTestID,
    onRefresh,
    refreshing = false,
    header,
    banner,
    footer,
    onRoom,
    footerBleed = false,
    footerDivider = false,
    width = 'reading',
    background = 'primary',
    backdrop,
    fades = false,
    testID,
}: ScreenProps) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const rtl = useDirection() === 'rtl';
    const keyboardUp = useKeyboardState((s) => s.isVisible);
    const ambientBanner = useScreenBanner();
    const tag = useHeaderTag();
    const [pushed, setPushed] = useState(0);
    const shownBanner = banner === undefined ? ambientBanner : banner;
    const avoid = keyboard === 'avoid';
    const refreshControl = onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined;

    const has = (e: ScreenEdge) => edges.includes(e);
    const startInset = rtl ? insets.right : insets.left;
    const endInset = rtl ? insets.left : insets.right;
    const bg = { primary: colors.bgPrimary, secondary: colors.bgSecondary, recessed: colors.bgRecessed }[background];
    // The keyboard covers the bottom inset, so it applies only while the keyboard is down.
    const bottom = has('bottom') && !(avoid && keyboardUp) ? insets.bottom : 0;

    const cap = width === 'full' ? undefined : contentWidth[width];
    const { more, measure, scrolled } = useScrollEdges();
    const edgeProps = fades
        ? {
              onScroll: scrolled,
              onScrollEndDrag: scrolled,
              onMomentumScrollEnd: scrolled,
              scrollEventThrottle: 16,
              onLayout: (e: LayoutChangeEvent) => measure({ view: e.nativeEvent.layout.height }),
              onContentSizeChange: (_w: number, content: number) => measure({ content }),
          }
        : null;
    const column = (node: ReactNode) => (
        <View
            testID="screen-content"
            // Without scrolling, the column shrinks to the screen so a list inside it scrolls instead of spilling under the footer.
            style={[{ flexGrow: 1, flexShrink: scroll ? 0 : 1, width: '100%', alignSelf: 'center' }, cap ? { maxWidth: cap } : undefined]}
            // @ts-expect-error dataSet is a react-native-web prop, absent from the native View types
            dataSet={{ contentWidth: cap ? String(cap) : 'full' }}
        >
            {node}
        </View>
    );

    const body = scroll ? (
        // On web a scroll view's own flex: 1 sizes to its content and squeezes the footer.
        <View style={{ flex: 1, minHeight: 0 }}>
            {avoid ? (
                <KeyboardAwareScrollView
                    ref={scrollRef as never}
                    testID={scrollTestID}
                    style={{ flex: 1 }}
                    contentContainerStyle={{ flexGrow: 1 }}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="on-drag"
                    bottomOffset={keyboardOffset}
                    refreshControl={refreshControl}
                    {...edgeProps}
                >
                    {column(children)}
                </KeyboardAwareScrollView>
            ) : (
                <ScrollView
                    ref={scrollRef}
                    testID={scrollTestID}
                    style={{ flex: 1 }}
                    contentContainerStyle={{ flexGrow: 1 }}
                    keyboardShouldPersistTaps="handled"
                    refreshControl={refreshControl}
                    {...edgeProps}
                >
                    {column(children)}
                </ScrollView>
            )}
            {fades ? <EasedFade show={more.above} side="top" color={bg} testID="screen-fade-start" /> : null}
            {fades ? <EasedFade show={more.below} side="bottom" color={bg} testID="screen-fade" /> : null}
        </View>
    ) : (
        <View style={{ flex: 1 }}>{column(children)}</View>
    );

    const main = (
        <>
            {body}
            {footer ? (
                <View testID="screen-footer" style={[
                        // Only what a footer lets shrink (a list in it) gives way; the rest keeps its size.
                        { flexShrink: 1, minHeight: 0 },
                        footerBleed ? undefined : { paddingHorizontal: space.gutter, paddingVertical: footerDivider ? space.md : space.sm },
                        footerDivider ? { borderTopWidth: 1, borderTopColor: colors.border } : undefined,
                    ]}>
                    <View style={[{ width: '100%', alignSelf: 'center', flexShrink: 1, minHeight: 0 }, cap ? { maxWidth: cap } : undefined]}>{footer}</View>
                </View>
            ) : null}
        </>
    );
    const content = (
        <>
            {shownBanner ? <ScreenBannerSlot banner={shownBanner} cap={cap} onPush={setPushed} /> : null}
            <PushedDown value={pushed}>
                {header ??
                    (tag ? (
                        <View style={{ alignItems: 'flex-start', paddingHorizontal: space.lg, paddingVertical: space.sm }}>
                            <ClearOfControls below={space.sm} margin={space.lg}>
                                <HeaderTag />
                            </ClearOfControls>
                        </View>
                    ) : null)}
            </PushedDown>
            {onRoom ? (
                <View style={{ flex: 1, minHeight: 0 }} onLayout={(e) => onRoom(e.nativeEvent.layout.height)} testID="screen-room">
                    {main}
                </View>
            ) : (
                main
            )}
        </>
    );

    return (
        <View
            testID={testID}
            style={{
                flex: 1,
                backgroundColor: bg,
                paddingTop: has('top') ? insets.top : 0,
                paddingBottom: bottom,
                paddingStart: has('start') ? startInset : 0,
                paddingEnd: has('end') ? endInset : 0,
            }}
        >
            {backdrop}
            {avoid ? (
                <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
                    {content}
                </KeyboardAvoidingView>
            ) : (
                content
            )}
        </View>
    );
}
