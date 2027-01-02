// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Platform, View, type ViewProps } from 'react-native';

/** Where a part of the preview sits inside its parent. */
export interface Span {
    y: number;
    height: number;
}

/** Measures every part below it again. */
export type Remeasure = Set<() => void>;
/** Unset on a phone, which tells of every move. */
export const RemeasureContext = createContext<Remeasure | null>(null);

/** Lines of what is approved: where they are, how their text is set, and how many more they stand in for. */
export interface ContentSpan extends Span {
    role: 'caption' | 'label';
    /** Lines left out here; the text that says so is GAIA's own and isn't one of them. */
    left?: number;
    /** How tall each text in it was drawn, from the top down with nothing between them. Unset, it is one text. */
    heights?: readonly number[];
    /** The last line with text in it is waited for: which one that is, counted from the end. */
    end?: number;
}
/** The height of a part that is waited for and not laid out yet. */
export const UNPLACED = -1;
/** Collects the lines of what is approved, each placed in the view that listens; null when they are gone. Unset where nothing counts them. */
export const ContentContext = createContext<((id: string, at: ContentSpan | null) => void) | null>(null);

/** Marks lines of what is approved, for the count of those still below. Everything unmarked is GAIA's own. */
export function Content({ role = 'caption', left, heights, end, name, children, ...view }: Omit<ViewProps, 'onLayout' | 'role'> & Pick<Partial<ContentSpan>, 'role' | 'left' | 'heights' | 'end'> & { name?: string; children: ReactNode }) {
    const report = useContext(ContentContext);
    const own = useId();
    const id = name ?? own;
    const at = useRef<Span | null>(null);
    const tell = useCallback(() => {
        if (at.current) report?.(id, { ...at.current, role, left, heights, end });
        else if (end) report?.(id, { y: 0, height: UNPLACED, role, end });
    }, [report, id, role, left, heights, end]);
    useLayoutEffect(() => {
        tell();
        return () => report?.(id, null);
    }, [tell, report, id]);
    return (
        <Measured
            testID={end && report ? 'perm-lead-end' : undefined}
            {...view}
            onMeasured={(now) => {
                at.current = now;
                tell();
            }}
        >
            <ContentContext.Provider value={null}>{children}</ContentContext.Provider>
        </Measured>
    );
}

const nothing = () => undefined;
/** A view between what is approved and the box, so its place is known. */
export function Placed(view: Omit<ViewProps, 'onLayout'> & { children: ReactNode }) {
    return <Measured testID="perm-placed" {...view} onMeasured={nothing} />;
}

/** Tells where it was laid out, on mount and at each change; a browser tells only of a new size. Jest's setup answers for this one. */
export function Measured({ onMeasured, children, ...view }: Omit<ViewProps, 'onLayout'> & { onMeasured(at: Span): void; children: ReactNode }) {
    const again = useContext(RemeasureContext);
    const node = useRef<ComponentRef<typeof View>>(null);
    const report = useContext(ContentContext);
    const own = useRef<Span | null>(null);
    const inside = useRef(new Map<string, ContentSpan>());
    const onInside = useCallback(
        (id: string, at: ContentSpan | null) => {
            if (at) inside.current.set(id, at);
            else inside.current.delete(id);
            if (!at) report?.(id, null);
            else if (own.current) report?.(id, { ...at, y: own.current.y + at.y });
            else if (at.end) report?.(id, { ...at, height: UNPLACED });
        },
        [report],
    );
    const measured = (at: Span) => {
        own.current = at;
        inside.current.forEach((it, id) => report?.(id, { ...it, y: at.y + it.y }));
        onMeasured(at);
    };
    const latest = useRef(measured);
    useEffect(() => {
        latest.current = measured;
    });
    useEffect(() => {
        if (Platform.OS !== 'web' || !again) return undefined;
        const measure = () => node.current?.measure((_x, y, _width, height) => latest.current({ y, height }));
        again.add(measure);
        return () => {
            again.delete(measure);
        };
    }, [again]);
    return (
        <View ref={node} {...view} onLayout={(e) => measured({ y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height })}>
            <ContentContext.Provider value={report ? onInside : null}>{children}</ContentContext.Provider>
        </View>
    );
}
