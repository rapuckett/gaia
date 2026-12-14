// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef } from 'react';
import { Keyboard, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { diagLine, formatFields, type DiagValue } from './diagLog';

/** What the chat list, its screen and the menu report while the menu opens and closes. Names only: fields are numbers and booleans. */
export type DrawerEvent =
    | 'list-mount'
    | 'list-unmount'
    | 'list-render'
    | 'scroll'
    | 'content-size'
    | 'area-layout'
    | 'scroll-to-index'
    | 'scroll-to-index-failed'
    | 'jump-to-bottom'
    | 'keyboardWillShow'
    | 'keyboardWillHide'
    | 'keyboardDidHide'
    | 'drawer-open'
    | 'drawer-closed'
    | 'footer-layout'
    | 'transcript-layout';

/** One `GAIA_DRAWER_SCROLL <ms> <event> k=v …` line. */
export function drawerDiag(event: DrawerEvent, fields?: Record<string, DiagValue>): void {
    diagLine('GAIA_DRAWER_SCROLL', formatFields(event, fields));
}

/** A run of scroll or size events keeps a line every SAMPLE_MS, plus any move of JUMP_PX or more, so a long scroll can't push the menu's lines out of the ring. */
export const SAMPLE_MS = 100;
export const JUMP_PX = 100;

function useSampled(event: 'scroll' | 'content-size') {
    const last = useRef({ at: -Infinity, value: NaN });
    return useCallback(
        (value: number, fields: Record<string, DiagValue>) => {
            const now = Date.now();
            const prev = last.current;
            if (now - prev.at < SAMPLE_MS && Math.abs(value - prev.value) < JUMP_PX) return;
            last.current = { at: now, value };
            drawerDiag(event, fields);
        },
        [event],
    );
}

/** The chat list's mount, unmount and keyboard events, and a render line whenever what it renders with changes. */
export function useListDiag(state: { following: boolean; rows: number; loading: boolean; error: boolean }): void {
    useEffect(() => {
        drawerDiag('list-mount');
        const subs = (['keyboardWillShow', 'keyboardWillHide', 'keyboardDidHide'] as const).map((name) => Keyboard.addListener(name, () => drawerDiag(name)));
        return () => {
            drawerDiag('list-unmount');
            subs.forEach((s) => s.remove());
        };
    }, []);
    const { following, rows, loading, error } = state;
    useEffect(() => {
        drawerDiag('list-render', { following, mvcp: !following, rows, loading, error });
    }, [following, rows, loading, error]);
}

/** Wraps the list's scroll handler with a sampled `scroll` line, and gives a sampled `content-size` handler. */
export function useScrollDiag(onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void) {
    const scrollLine = useSampled('scroll');
    const sizeLine = useSampled('content-size');
    const scrolled = useCallback(
        (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            const n = event.nativeEvent;
            scrollLine(n.contentOffset.y, { y: n.contentOffset.y, content: n.contentSize.height, frame: n.layoutMeasurement.height });
            onScroll(event);
        },
        [onScroll, scrollLine],
    );
    const sized = useCallback((_w: number, h: number) => sizeLine(h, { h }), [sizeLine]);
    return { onScroll: scrolled, onContentSizeChange: sized };
}
