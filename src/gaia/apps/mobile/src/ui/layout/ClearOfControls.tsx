// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, type ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDirection } from '@/i18n/useT';
import { useCoveredFrames, type CoveredFrame } from '@/platform/windowControls';

import { PRESSABLE_MIN_SIZE } from '../controls/Pressable';
import { useLargeText } from '../theme/a11y';
import { space } from '../tokens/space';
import { HeaderTag } from './HeaderTag';
import { Row } from './layout';

/** Physical sides, never start and end: the window controls stay where the system puts them in every language. */
export interface Sides {
    left: number;
    right: number;
}

export interface Bar {
    top: number;
    height: number;
    /** How far the bar's content starts from each side of the window. */
    sides: Sides;
}

/** The room a bar leaves on each side so its content starts past whatever covers it there. */
export function roomBeside(frames: readonly CoveredFrame[], bar: Bar, windowWidth: number, gap: number = space.sm): Sides {
    const room = { left: 0, right: 0 };
    for (const f of frames) {
        if (f.y >= bar.top + bar.height || f.y + f.height <= bar.top) continue;
        const side = f.x + f.width / 2 <= windowWidth / 2 ? 'left' : 'right';
        const reach = side === 'left' ? f.x + f.width : windowWidth - f.x;
        // Something in the middle or right across, such as a status bar, is not at a side.
        if (reach > windowWidth / 2) continue;
        room[side] = Math.max(room[side], reach + gap - bar.sides[side]);
    }
    return room;
}

const WHOLE: Sides = { left: 0, right: 0 };
const PaneContext = createContext<Sides>(WHOLE);
const PushedDownContext = createContext(0);

/** Says how far the part of the window its children fill is from each side; none means the whole window, as in a full-screen modal. */
export function WindowPane({ left = 0, right = 0, children }: Partial<Sides> & { children?: ReactNode }) {
    return <PaneContext.Provider value={left || right ? { left, right } : WHOLE}>{children}</PaneContext.Provider>;
}

/** Says how far a banner pushes the header below it down. */
export const PushedDown = PushedDownContext.Provider;

export interface ClearOfControlsProps {
    children?: ReactNode;
    /** From the safe area's top, or the banner's end, to these children. */
    below: number;
    height?: number;
    /** The space already between them and each side of their pane. */
    margin: number;
    /** The widest their centered column gets. */
    cap?: number;
}

type Placement = Omit<ClearOfControlsProps, 'children'>;

/** How far in from each side something at this place has to start to clear whatever covers it there. */
export function useControlsRoom({ below, height = PRESSABLE_MIN_SIZE, margin, cap }: Placement): Sides {
    const insets = useSafeAreaInsets();
    // The window as the page was laid out in it: React Native's own size can be the whole screen's before a window is up.
    const { width } = useSafeAreaFrame();
    const frames = useCoveredFrames(insets.top, width);
    const pane = useContext(PaneContext);
    const pushed = useContext(PushedDownContext);
    const sides = { left: pane.left + insets.left, right: pane.right + insets.right };
    const centered = cap ? Math.max(0, (width - sides.left - sides.right - cap) / 2) : 0;
    return roomBeside(
        frames,
        { top: insets.top + pushed + below, height, sides: { left: sides.left + centered + margin, right: sides.right + centered + margin } },
        width,
    );
}

/** Keeps its children clear of the window controls an iPad draws over the app's top corner. Adds nothing where there are none. */
export function ClearOfControls({ children, ...place }: ClearOfControlsProps) {
    const { left, right } = useControlsRoom(place);
    const rtl = useDirection() === 'rtl';
    // React Native swaps left and right in a right-to-left layout, so the padding is given as start and end.
    const style = left || right ? { paddingStart: rtl ? right : left, paddingEnd: rtl ? left : right } : undefined;
    return <View style={style}>{children}</View>;
}

/** The row of a full-height page's top bar: its buttons and title, inside the bar's `lg` and `sm` padding. */
export function HeaderRow({ children, role = true }: { children?: ReactNode; /** Off where the bar around it is already the header. */ role?: boolean }) {
    return (
        <ClearOfControls below={space.sm} margin={space.lg}>
            <Row gap="sm" accessibilityRole={role ? 'header' : undefined}>
                {children}
            </Row>
        </ClearOfControls>
    );
}

/**
 * A page's top bar with a title between its buttons. At large text sizes the title goes under them, on the bar's whole width,
 * so a long word isn't split in what they leave it.
 */
export function TitleBar({ start, end, children }: { start?: ReactNode; end?: ReactNode; children?: ReactNode }) {
    const largeText = useLargeText();
    if (largeText) {
        return (
            <View style={{ gap: space.xs }} accessibilityRole="header">
                <HeaderRow role={false}>
                    {start}
                    <HeaderTag />
                    <View style={{ flex: 1 }} />
                    {end}
                </HeaderRow>
                <View>{children}</View>
            </View>
        );
    }
    return (
        <HeaderRow>
            {start}
            <HeaderTag />
            <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
            {end}
        </HeaderRow>
    );
}
