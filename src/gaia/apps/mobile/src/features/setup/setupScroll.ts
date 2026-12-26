// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, type ComponentRef, type RefObject } from 'react';
import { AccessibilityInfo, findNodeHandle, Platform, type ScrollView, type View } from 'react-native';

/** Kept between a focused field and the keyboard: room for the button under it (8 gap, 44 tall, 16 spare). */
export const SETUP_KEYBOARD_CLEARANCE = 8 + 44 + 16;

/** The setup screen's scroller, so a step can scroll one of its own views into place. */
export const SetupScrollContext = createContext<RefObject<ComponentRef<typeof ScrollView> | null> | null>(null);

/** Scrolls `node` to the top of the setup screen's scroller; false when either is not laid out yet. */
export function scrollNodeToTop(
    scroll: RefObject<ComponentRef<typeof ScrollView> | null> | null,
    node: ComponentRef<typeof View> | null,
    gap = 16,
): boolean {
    const scroller = scroll?.current;
    const inner = scroller?.getInnerViewRef?.() ?? scroller?.getInnerViewNode?.();
    if (!scroller || !node || !inner) return false;
    node.measureLayout(inner as never, (_x: number, y: number) => scroller.scrollTo({ y: Math.max(0, y - gap), animated: true }), () => undefined);
    return true;
}

/** Moves the screen reader to `node`, as a page change would; nothing when it has no native view yet. */
export function focusNode(node: ComponentRef<typeof View> | null): void {
    // react-native-web's findNodeHandle throws, and the browser has no screen-reader focus to move this way.
    if (Platform.OS === 'web') return;
    const tag = findNodeHandle(node);
    if (tag != null) AccessibilityInfo.setAccessibilityFocus(tag);
}
