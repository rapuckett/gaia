// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect, useImperativeHandle, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ViewStyle } from 'react-native';
import { Presence } from '../motion/Presence';
import { a11yVisibility } from '../theme/a11y';
import { useTheme } from '../theme/ThemeProvider';
import { SCROLL_FADE_WIDTH } from './ScrollFade';

const SLICES = 12;
const SLICE_HEIGHT = SCROLL_FADE_WIDTH / SLICES;
// Same ramp as ScrollFade, from the content side to the edge.
const RAMP = Array.from({ length: SLICES }, (_, i) => ((i + 1) / SLICES) ** 1.4);

/** After this long without a scroll event, the last one is over: iOS sends no end for a drag that doesn't coast. */
const SCROLL_REST_MS = 300;

/** What the box shows of its content, in points. */
export interface ScrollWindow {
    content: number;
    view: number;
    /** How much is above the top edge, and below the bottom one. */
    above: number;
    below: number;
    /** It got there by a finger's drag, or the coasting after it. */
    dragged: boolean;
}

/** Scrolls the box for a tap that asks for what is further along. */
export interface VScrollHandle {
    scrollTo(y: number, animated: boolean): void;
}

export interface VScrollFadeProps {
    ref?: Ref<VScrollHandle>;
    /** Height in points at which the box stops growing and its content scrolls inside. */
    maxHeight: number;
    children?: ReactNode;
    /** Color the fades start from: the surface the box sits on. Defaults to the primary background. */
    background?: string;
    /** Outer box's testID; the scroller is `<testID>-scroll`, the fades `<testID>-fade-start` and `<testID>-fade`. */
    testID?: string;
    keyboardShouldPersistTaps?: 'never' | 'always' | 'handled';
    /** Told what the box shows, each time that changes. */
    onWindow?(now: ScrollWindow): void;
    /** False stops Android from scrolling to a child that takes focus, as text a person can select does by itself. Arrow keys still scroll. */
    scrollsToFocus?: boolean;
    /** The last item's height. It shows again each time the content or the box changes size: whole, or from its top when it is taller than the box. */
    pinLast?: number;
    style?: ViewStyle;
}

/** The fade alone, over an edge of the box it is in: for a list that scrolls itself. `height`, when given, takes at most a quarter of that box. */
export function Fade({ side, color, height, testID }: { side: 'top' | 'bottom'; color: string; height?: number; testID?: string }) {
    const slices = side === 'bottom' ? RAMP : [...RAMP].reverse();
    return (
        <View pointerEvents="none" testID={testID} style={{ position: 'absolute', start: 0, end: 0, height: height ?? SCROLL_FADE_WIDTH, maxHeight: height === undefined ? undefined : '25%', [side]: 0 }}>
            {slices.map((o, i) => (
                <View key={i} style={{ ...(height === undefined ? { height: SLICE_HEIGHT } : { flex: 1 }), backgroundColor: color, opacity: o }} />
            ))}
        </View>
    );
}

/** `Fade` that eases in and out as `show` changes, instead of popping. It takes no taps and screen readers skip it. */
export function EasedFade({ show, ...fade }: { show: boolean } & Omit<Parameters<typeof Fade>[0], 'height'>) {
    // Grows with the text: at the largest sizes 24 pt fits in the gap between two lines and shows nothing.
    const height = SCROLL_FADE_WIDTH * Math.max(1, useWindowDimensions().fontScale);
    return (
        <Presence show={show} kind="quickFade" style={OVER}>
            <View style={StyleSheet.absoluteFill} {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })}>
                <Fade {...fade} height={height} />
            </View>
        </Presence>
    );
}

const OVER = [StyleSheet.absoluteFill, { pointerEvents: 'none' as const }];

const PIN_GAP = 16;

/**
 * A vertically capped scroll region with a 24 pt fade at each edge while more content is hidden that way. It draws no
 * frame: what scrolls inside keeps its own borders and fades out at the cut.
 */
export function VScrollFade({ ref, maxHeight, children, background, testID, keyboardShouldPersistTaps, onWindow, scrollsToFocus = true, pinLast, style }: VScrollFadeProps) {
    const { colors } = useTheme();
    const [box, setBox] = useState({ view: 0, content: 0 });
    const [at, setAt] = useState({ offset: 0, dragged: false });
    const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
    useImperativeHandle(ref, () => ({ scrollTo: (y, animated) => scroller.current?.scrollTo({ y, animated }) }), []);
    useEffect(() => {
        if (pinLast === undefined || box.view === 0 || box.content <= box.view) return;
        // Clear of the fade at the top edge.
        const top = Math.max(0, box.content - pinLast - PIN_GAP);
        scroller.current?.scrollTo({ y: Math.min(top, box.content - box.view), animated: false });
    }, [pinLast, box.content, box.view]);
    const finger = useRef(false);
    const byDrag = useRef(false);
    const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(rest.current), []);
    const moved = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const offset = e.nativeEvent.contentOffset.y;
        const dragged = byDrag.current;
        setAt((was) => (was.offset === offset && was.dragged === dragged ? was : { offset, dragged }));
        clearTimeout(rest.current);
        if (!finger.current) rest.current = setTimeout(() => (byDrag.current = false), SCROLL_REST_MS);
    };
    const color = background ?? colors.bgPrimary;
    const overflowing = box.content > box.view + 1;
    const awayFromTop = overflowing && at.offset > 1;
    const more = overflowing && at.offset < box.content - box.view - 1;
    const above = awayFromTop ? at.offset : 0;
    const below = more ? box.content - box.view - at.offset : 0;
    useEffect(() => onWindow?.({ content: box.content, view: box.view, above, below, dragged: at.dragged }), [onWindow, box.content, box.view, above, below, at.dragged]);
    return (
        <View
            testID={testID}
            style={[{ flexGrow: 0, flexShrink: 0, maxHeight, overflow: 'hidden' }, style]}
        >
            <ScrollView
                ref={scroller}
                style={{ flexGrow: 0, flexShrink: 1 }}
                keyboardShouldPersistTaps={keyboardShouldPersistTaps}
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                scrollsChildToFocus={scrollsToFocus}
                // Every frame: Android drops the events in between, the last one too, so a longer gap can lose where a fling ended.
                scrollEventThrottle={16}
                testID={testID ? `${testID}-scroll` : undefined}
                onLayout={(e: LayoutChangeEvent) => setBox((b) => ({ ...b, view: e.nativeEvent.layout.height }))}
                onContentSizeChange={(_w, h) => setBox((b) => ({ ...b, content: h }))}
                onScroll={moved}
                onScrollBeginDrag={() => {
                    clearTimeout(rest.current);
                    finger.current = true;
                    byDrag.current = true;
                }}
                onScrollEndDrag={(e: NativeSyntheticEvent<NativeScrollEvent>) => {
                    finger.current = false;
                    moved(e);
                }}
                onMomentumScrollEnd={(e: NativeSyntheticEvent<NativeScrollEvent>) => {
                    moved(e);
                    byDrag.current = finger.current;
                }}
            >
                {children}
            </ScrollView>
            {awayFromTop ? <Fade side="top" color={color} testID={testID ? `${testID}-fade-start` : undefined} /> : null}
            {more ? <Fade side="bottom" color={color} testID={testID ? `${testID}-fade` : undefined} /> : null}
        </View>
    );
}
