// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, BackHandler, findNodeHandle, Platform, Pressable as RNPressable, ScrollView, Text as RNText, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { KeyboardAvoidingView, useKeyboardState } from 'react-native-keyboard-controller';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, ReduceMotion, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '@/i18n/useT';
import { IconButton } from '../controls/IconButton';
import { X } from '../icons';
import { HeaderTag, useHeaderTag } from '../layout/HeaderTag';
import { Row } from '../layout/layout';
import { SCROLL_FADE_WIDTH } from '../layout/ScrollFade';
import { EasedFade } from '../layout/VScrollFade';
import { useTheme } from '../theme/ThemeProvider';
import { FileName } from '../text/FileName';
import { Text } from '../text/Text';
import { motion } from '../tokens/generated';
import { sheetMaxWidth } from '../tokens/space';
import { a11yVisibility } from '../theme/a11y';
import { useScrollEdges } from '../layout/useScrollEdges';
import { openWindow } from './covers';
import { revealOffset, SheetScrollContext, type SheetScrollHandle } from './sheetScroll';
import { ExactText } from '../text/exactText';
import { sheetStore, type SheetEntry } from './sheetStore';

export const WIDE_BREAKPOINT = 600;
const DISMISS_DISTANCE = 100;
const DISMISS_VELOCITY = 900;
/** With less than this share of the sheet's height left for a body that doesn't fit, the title and footer scroll with it. */
const MIN_BODY_SHARE = 1 / 3;

const SheetScopeContext = createContext<string | undefined>(undefined);

export { SheetScrollContext, useSheetScroll, type SheetScrollHandle } from './sheetScroll';
const ParentSheetContext = createContext<string | undefined>(undefined);

const SheetArrivedContext = createContext(true);
/** How long after its slide should have ended a sheet counts as arrived, when no end was reported. */
export const ARRIVED_MARGIN_MS = 1000;

/** Whether the sheet this renders in has finished sliding in; true outside one. */
export function useSheetArrived() {
    return useContext(SheetArrivedContext);
}

/** The sheet whose content renders here, if any. */
export function useParentSheet() {
    return useContext(ParentSheetContext);
}

/** The scope a `Sheet` rendered here belongs to; undefined under the app's own host. */
export function useSheetScope() {
    return useContext(SheetScopeContext);
}

/** Hosts the sheets of everything inside it, so they render under this subtree's providers (a developer-gallery scene whose client differs from the app's). */
export function SheetScope({ children, id }: { children: ReactNode; /** Its name, for whoever opened it; unset, one of its own. */ id?: string }) {
    const own = useId();
    const scope = id ?? own;
    useLayoutEffect(() => openWindow(scope), [scope]);
    return (
        <SheetScopeContext.Provider value={scope}>
            <SheetHost scope={scope}>{children}</SheetHost>
        </SheetScopeContext.Provider>
    );
}

/** Wraps the app: hides it from screen readers while a sheet is open and draws the sheet over it. */
export function SheetHost({ children, scope }: { children: ReactNode; scope?: string }) {
    const state = useSyncExternalStore(sheetStore.subscribe, sheetStore.getState);
    const shown = state.active ? state.entries[state.active] : undefined;
    const active = shown && shown.scope === scope ? shown : undefined;
    const layers = active ? [active, ...state.stacked.flatMap((id) => state.entries[id] ?? [])] : [];
    // A host that goes away mid-sheet can't finish the exit, and the store would hold every later sheet behind it.
    useEffect(
        () => () => {
            // Again while the next one belongs here too: one shown over another takes its place.
            for (let s = sheetStore.getState(); s.active && s.entries[s.active]?.scope === scope; s = sheetStore.getState()) sheetStore.finished(s.active);
        },
        [scope],
    );
    return (
        <View style={{ flex: 1 }}>
            <View
                style={{ flex: 1 }}
                {...a11yVisibility({ accessibilityElementsHidden: !!active, importantForAccessibility: active ? 'no-hide-descendants' : 'auto' })}
            >
                {children}
            </View>
            {layers.map((entry, i) => (
                <ActiveSheet key={entry.id} entry={entry} covered={i < layers.length - 1} shaded={layers.slice(i + 1).some((over) => over.open)} />
            ))}
        </View>
    );
}

/**
 * Android back over a sheet: closes it and stops there, so the screen beneath doesn't also pop. A sheet that must be
 * answered keeps back; one already closing lets it through, so a second press is the next step back.
 */
export function backFromSheet(entry: Pick<SheetEntry, 'open' | 'dismissible' | 'onClose'>): boolean {
    if (!entry.open) return false;
    if (entry.dismissible) entry.onClose();
    return true;
}

/** `covered`: another sheet is drawn over this one. `shaded`: that sheet is open, so its scrim darkens the screen and this one's steps back. */
function ActiveSheet({ entry, covered, shaded }: { entry: SheetEntry; covered: boolean; shaded: boolean }) {
    const t = useT();
    const { colors, radius, space, shadows } = useTheme();
    const { width, height, fontScale } = useWindowDimensions();
    const appTag = useHeaderTag();
    const tag = appTag && entry.tagged !== false;
    const insets = useSafeAreaInsets();
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
    const { at: edges, more, measure, scrolled } = useScrollEdges();
    const surface = colors.bgPrimary;
    const keyboardHeight = useKeyboardState((k) => (k.isVisible ? k.height : 0));
    // The keyboard pads the panel upward; cap it so its header stays below the status bar and the body scrolls.
    const maxHeight = Math.min(height * 0.9, height - keyboardHeight - insets.top - space.sm);
    const reduced = useReducedMotion();
    const content = useRef<ComponentRef<typeof View>>(null);
    const wide = width >= WIDE_BREAKPOINT;
    const hasTitleRow = !!(entry.title || tag || (wide && entry.dismissible));
    // Heights that are the same in either mode, so the choice can't flip back and forth.
    const [titleCut, setTitleCut] = useState(false);
    const [sizes, setSizes] = useState<{ title?: number; content?: number; footer?: number }>({});
    const size = (part: keyof typeof sizes) => (e: LayoutChangeEvent) => {
        const h = e.nativeEvent.layout.height;
        setSizes((was) => (was[part] === h ? was : { ...was, [part]: h }));
    };
    // Without the keyboard, which must not move a form's buttons.
    const fullHeight = Math.min(height * 0.9, height - insets.top - space.sm);
    const titleHeight = hasTitleRow ? sizes.title : 0;
    const footerHeight = entry.footer ? sizes.footer : 0;
    const bodyRoom = fullHeight - (wide ? 0 : insets.bottom + space.sm + 4 + space.xs) - (titleHeight ?? 0) - (footerHeight ?? 0);
    const compact =
        titleHeight !== undefined && footerHeight !== undefined && sizes.content !== undefined && bodyRoom < fullHeight * MIN_BODY_SHARE && sizes.content + space.lg > bodyRoom;
    // The wide layout's title row holds the close button, so it stays put.
    const titleScrolls = compact && !wide;
    const scrollHandle = useMemo<SheetScrollHandle>(
        () => ({
            scrollTo(target) {
                const inner = content.current;
                if (!target || !inner) return;
                target.measureLayout(
                    inner,
                    (_x, y) => scrollRef.current?.scrollTo({ y: Math.max(0, y + (titleScrolls ? (titleHeight ?? 0) : 0)), animated: !reduced }),
                    () => undefined,
                );
            },
            reveal(target) {
                const inner = content.current;
                if (!target || !inner) return;
                target.measureLayout(
                    inner,
                    (_x, y, _w, h) => {
                        const top = y + (titleScrolls ? (titleHeight ?? 0) : 0);
                        // Clear of the fade at the body's end, which grows with the text.
                        const fade = Math.min(SCROLL_FADE_WIDTH * Math.max(1, fontScale), edges.current.view / 4);
                        const to = revealOffset(top, top + h + fade, edges.current.offset, edges.current.view);
                        if (to !== null) scrollRef.current?.scrollTo({ y: to, animated: !reduced });
                    },
                    () => undefined,
                );
            },
        }),
        [reduced, titleScrolls, titleHeight, fontScale, edges],
    );
    const progress = useSharedValue(0);
    const drag = useSharedValue(0);
    const latest = useRef(entry);
    const isCovered = useRef(covered);
    useEffect(() => {
        latest.current = entry;
        isCovered.current = covered;
    });
    const titleRef = useRef<ComponentRef<typeof RNText>>(null);
    // The screen reader moves to the title (else the body) once the open animation has ended and it is laid out, whichever is last.
    const focus = useRef({ arrived: false, placed: false, done: false });
    const focusFirst = useCallback(() => {
        // The web has no screen-reader focus to move here, and react-native-web's findNodeHandle throws.
        if (Platform.OS === 'web') return;
        const f = focus.current;
        if (f.done || !f.arrived || !f.placed || isCovered.current || !latest.current.open) return;
        const node = findNodeHandle((latest.current.title ? titleRef : content).current);
        if (node == null) return;
        f.done = true;
        AccessibilityInfo.setAccessibilityFocus(node);
    }, []);
    const onPlaced = useCallback(() => {
        focus.current.placed = true;
        focusFirst();
    }, [focusFirst]);
    // A title that moved into or out of the scroller is a new view: a focus already given to it is given again.
    useEffect(() => {
        if (!focus.current.done) return;
        focus.current.done = false;
        focusFirst();
    }, [titleScrolls, focusFirst]);
    const [arrived, setArrived] = useState(false);
    // As it renders, so what an opening first paints is already on its way in. One that closes stays as it was.
    const [wasOpen, setWasOpen] = useState(entry.open);
    if (wasOpen !== entry.open) {
        setWasOpen(entry.open);
        if (entry.open) setArrived(false);
    }
    /** Which opening or closing is running: an earlier one's end, told late, says nothing about this one. */
    const run = useRef(0);
    const onArrived = useCallback(
        (from: number) => {
            if (from !== run.current) return;
            setArrived(true);
            focus.current.arrived = true;
            focusFirst();
        },
        [focusFirst],
    );

    // Once the sheet over this one has gone, focus comes back: on the web to the control that had it, else to this sheet's title.
    const returnTo = useRef<Element | null>(null);
    const wasCovered = useRef(false);
    useEffect(() => {
        const uncovered = wasCovered.current && !covered;
        wasCovered.current = covered;
        if (Platform.OS === 'web') {
            if (covered) returnTo.current = document.activeElement;
            else if (uncovered) (returnTo.current as HTMLElement | null)?.focus?.();
        } else if (uncovered) {
            focus.current.done = false;
            focusFirst();
        }
    }, [covered, focusFirst]);

    const dismiss = () => {
        if (latest.current.dismissible && latest.current.open) latest.current.onClose();
    };

    // A sheet opened over this one registers later, so Android asks it first.
    useEffect(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => backFromSheet(latest.current));
        return () => sub.remove();
    }, []);

    useEffect(() => {
        const ms = reduced || !entry.open ? motion.duration.Fast : motion.duration.standard;
        // Never: Reanimated would skip the fade under the system setting, and the sheet would pop.
        const config = { duration: ms, easing: Easing.bezier(...motion.easing.standard), reduceMotion: ReduceMotion.Never };
        const opening = entry.open;
        const from = (run.current += 1);
        focus.current.arrived = false;
        if (!opening) focus.current.done = false;
        progress.value = withTiming(opening ? 1 : 0, config, (finished) => {
            if (finished && opening) runOnJS(onArrived)(from);
        });
        const timer = opening ? setTimeout(() => setArrived(true), ms + ARRIVED_MARGIN_MS) : setTimeout(() => sheetStore.finished(entry.id), ms);
        return () => clearTimeout(timer);
    }, [entry.open, entry.id, reduced, progress, onArrived]);

    const pan = usePanGesture({
        runOnJS: true,
        enabled: entry.dismissible && !wide,
        activeOffsetY: 8,
        onUpdate: (e) => {
            drag.value = Math.max(0, e.translationY);
        },
        onDeactivate: (e) => {
            if (drag.value > DISMISS_DISTANCE || e.velocityY > DISMISS_VELOCITY) dismiss();
            // The sheet slides back unless the parent closed it.
            setTimeout(() => {
                if (latest.current.open) drag.value = withTiming(0, { duration: motion.duration.Fast, reduceMotion: ReduceMotion.Never });
            }, 50);
        },
    });

    const scrim = useSharedValue(shaded ? 0 : 1);
    useEffect(() => {
        scrim.value = withTiming(shaded ? 0 : 1, { duration: reduced ? motion.duration.Fast : motion.duration.standard, reduceMotion: ReduceMotion.Never });
    }, [shaded, reduced, scrim]);
    const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.value * scrim.value }));
    const panelStyle = useAnimatedStyle(() =>
        reduced
            ? wide
                ? { opacity: progress.value }
                : { opacity: progress.value, transform: [{ translateY: drag.value }] }
            : wide
            ? { opacity: progress.value, transform: [{ scale: 0.96 + 0.04 * progress.value }] }
            : { transform: [{ translateY: (1 - progress.value) * height + drag.value }] },
    );

    const titleRow = hasTitleRow ? (
            <View testID="sheet-title-box" onLayout={size('title')}>
                <Row gap="sm" justify="between">
                    {/* With no title beside it to set the gap, the tag keeps the title's own from what follows. */}
                    {tag ? <View testID="sheet-tag" style={{ paddingStart: space.lg, paddingVertical: entry.title ? 0 : space.sm }}><HeaderTag /></View> : null}
                    <View onLayout={entry.title ? onPlaced : undefined} style={{ flex: 1, minWidth: 0, paddingHorizontal: space.lg, paddingVertical: space.sm }}>
                        {entry.title ? (
                            entry.fileTitle ? (
                                <FileName ref={titleRef} role="title" weight="semibold" lines={2} accessibilityRole="header" maxScale={entry.maxScale} onCut={setTitleCut}>
                                    {entry.title}
                                </FileName>
                            ) : (
                                <Text ref={titleRef} role="title" weight="semibold" accessibilityRole="header" maxScale={entry.maxScale}>
                                    {entry.title}
                                </Text>
                            )
                        ) : null}
                    </View>
                    {wide && entry.dismissible ? <IconButton icon={X} label={t('sp.closeShort')} variant="ghost" onPress={dismiss} /> : null}
                </Row>
            </View>
    ) : null;

    const header = (
        <View>
            {wide ? null : (
                // A taller drag area once the title has scrolled away from it.
                <View style={{ alignItems: 'center', paddingTop: space.sm, paddingBottom: space.xs, ...(titleScrolls ? { minHeight: 44, justifyContent: 'center' } : null) }}>
                    <View testID="sheet-handle" style={{ width: 40, height: 4, borderRadius: radius.full, backgroundColor: colors.border }} />
                </View>
            )}
            {titleScrolls ? null : titleRow}
        </View>
    );

    const footer = entry.footer ? (
        <View testID="sheet-footer" onLayout={size('footer')} style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingTop: space.md, paddingHorizontal: space.gutter, paddingBottom: space.lg }}>
            {entry.footer}
        </View>
    ) : null;

    return (
        <ExactText.Provider value={!!entry.exact}>
            <ParentSheetContext.Provider value={entry.id}>
            <SheetScrollContext.Provider value={scrollHandle}>
            <SheetArrivedContext.Provider value={arrived}>
            <View
                style={StyleSheet.absoluteFill}
                pointerEvents={covered ? 'none' : 'auto'}
                accessibilityViewIsModal={!covered}
                onAccessibilityEscape={dismiss}
                testID="sheet-host-overlay"
                {...a11yVisibility({ accessibilityElementsHidden: covered, importantForAccessibility: covered ? 'no-hide-descendants' : 'auto' })}
            >
                <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bgModalOverlay }, scrimStyle]}>
                    <RNPressable
                        style={StyleSheet.absoluteFill}
                        onPress={dismiss}
                        accessible={entry.dismissible}
                        accessibilityRole="button"
                        accessibilityLabel={t('sp.closeShort')}
                        testID="sheet-scrim"
                    />
                </Animated.View>
                <KeyboardAvoidingView
                    behavior="padding"
                    pointerEvents="box-none"
                    style={{ flex: 1, justifyContent: wide ? 'center' : 'flex-end', alignItems: wide ? 'center' : 'stretch' }}
                >
                    <Animated.View
                        style={[
                            {
                                backgroundColor: surface,
                                maxHeight,
                                width: '100%',
                                maxWidth: sheetMaxWidth,
                                alignSelf: 'center',
                                ...(wide
                                    ? { width: sheetMaxWidth, maxWidth: '100%', borderRadius: radius.xl }
                                    : { borderTopStartRadius: radius.xl, borderTopEndRadius: radius.xl, paddingBottom: keyboardHeight > 0 ? 0 : insets.bottom }),
                                boxShadow: shadows.lg,
                            },
                            panelStyle,
                        ]}
                    >
                        {wide ? header : <GestureDetector gesture={pan}>{header}</GestureDetector>}
                        <View style={{ flexShrink: 1 }}>
                            <ScrollView
                                ref={scrollRef}
                                testID={entry.scrollTestID ?? 'sheet-scroll'}
                                // Every frame, and again where a drag or fling ends: Android can drop the last scroll event.
                                scrollEventThrottle={16}
                                onScroll={scrolled}
                                onScrollEndDrag={scrolled}
                                onMomentumScrollEnd={scrolled}
                                onLayout={(e) => measure({ view: e.nativeEvent.layout.height })}
                                onContentSizeChange={(_w, content) => {
                                    measure({ content });
                                    if (!entry.scrollToEnd) return;
                                    // The end of the body, not of the buttons that scroll below it.
                                    if (compact) scrollRef.current?.scrollTo({ y: Math.max(0, content - (footerHeight ?? 0) - edges.current.view), animated: true });
                                    else scrollRef.current?.scrollToEnd({ animated: true });
                                }}
                                keyboardShouldPersistTaps="handled"
                                style={{ flexGrow: 0, flexShrink: 1 }}
                            >
                                {titleScrolls ? titleRow : null}
                                <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg }}>
                                    <View
                                        ref={content}
                                        collapsable={false}
                                        testID="sheet-content"
                                        onLayout={(e) => {
                                            size('content')(e);
                                            if (!entry.title) onPlaced();
                                        }}
                                    >
                                        {entry.fileTitle && titleCut ? (
                                            <View style={{ paddingBottom: space.md }}>
                                                <Text role="caption" tone="secondary" selectable dir="ltr" align="ltr" testID="sheet-full-name">
                                                    {entry.title}
                                                </Text>
                                            </View>
                                        ) : null}
                                        {entry.children}
                                    </View>
                                </View>
                                {compact ? footer : null}
                            </ScrollView>
                            <EasedFade show={more.above} side="top" color={surface} testID="sheet-fade-start" />
                            <EasedFade show={more.below} side="bottom" color={surface} testID="sheet-fade" />
                        </View>
                        {compact ? null : footer}
                    </Animated.View>
                </KeyboardAvoidingView>
            </View>
            </SheetArrivedContext.Provider>
            </SheetScrollContext.Provider>
            </ParentSheetContext.Provider>
        </ExactText.Provider>
    );
}
