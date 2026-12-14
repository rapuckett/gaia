// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';

import { motion } from '@/ui/tokens/generated';

/** With a screen reader running the hold is at least this long, so Undo can be reached before it expires. */
export const SCREEN_READER_HOLD_MS = 10_000;

export interface UndoOptions<T> {
    /** Runs the removal for good. Called once the hold ends, on a flush, or from Try again. A rejection is shown, never swallowed. */
    commit(item: T): Promise<unknown>;
    /** Called with the held item when Undo is pressed, for removals already applied that Undo must put back. */
    onUndo?(item: T): void;
    holdMs?: number;
}

export interface UndoFailure<T> {
    item: T;
    error: unknown;
}

export interface Undo<T> {
    /** What the bar says while an action is held, else null. */
    message: string | null;
    /** The items to keep out of their list: the one held, and any whose removal is still being sent. */
    hidden: readonly T[];
    failure: UndoFailure<T> | null;
    /** Hides `item` for the hold and then commits it; a second defer commits the first at once. */
    defer(item: T, message: string): void;
    /** Cancels the held action: nothing is sent and the item comes back. */
    undo(): void;
    /** Commits the held action now. */
    flush(): Promise<void>;
    /** Sends the failed removal again; the item hides until it settles. */
    retry(): void;
    dismissFailure(): void;
}

interface View<T> {
    held: { item: T; message: string } | null;
    sending: readonly T[];
    failure: UndoFailure<T> | null;
}

/** A removal that waits `motion.undoHold` ms for an Undo, and is sent at once when the app leaves the foreground. */
export function useUndo<T>({ commit, onUndo, holdMs = motion.undoHold }: UndoOptions<T>): Undo<T> {
    const [view, setView] = useState<View<T>>({ held: null, sending: [], failure: null });
    // Callbacks (timer, AppState, unmount) must see the latest state, not the render they were made in.
    const now = useRef<View<T>>(view);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const screenReader = useRef(false);
    const latest = useRef({ commit, onUndo, holdMs });
    useEffect(() => {
        latest.current = { commit, onUndo, holdMs };
    }, [commit, onUndo, holdMs]);

    const set = useCallback((next: Partial<View<T>>) => {
        now.current = { ...now.current, ...next };
        setView(now.current);
    }, []);

    const stopTimer = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    }, []);

    const send = useCallback(
        (item: T) => {
            set({ sending: [...now.current.sending, item], failure: null });
            const done = (failure?: UndoFailure<T>) => set({ sending: now.current.sending.filter((i) => i !== item), ...(failure ? { failure } : {}) });
            return latest.current.commit(item).then(
                () => done(),
                (error: unknown) => done({ item, error }),
            );
        },
        [set],
    );

    const flush = useCallback(async () => {
        stopTimer();
        const held = now.current.held;
        if (!held) return;
        set({ held: null });
        await send(held.item);
    }, [send, set, stopTimer]);

    const defer = useCallback(
        (item: T, message: string) => {
            void flush();
            set({ held: { item, message }, failure: null });
            const hold = screenReader.current ? Math.max(latest.current.holdMs, SCREEN_READER_HOLD_MS) : latest.current.holdMs;
            timer.current = setTimeout(() => void flush(), hold);
        },
        [flush, set],
    );

    const undo = useCallback(() => {
        stopTimer();
        const held = now.current.held;
        set({ held: null });
        if (held) latest.current.onUndo?.(held.item);
    }, [set, stopTimer]);

    const retry = useCallback(() => {
        const failed = now.current.failure;
        if (failed) void send(failed.item);
    }, [send]);

    const dismissFailure = useCallback(() => set({ failure: null }), [set]);

    useEffect(() => {
        void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
            screenReader.current = on;
        });
        const reader = AccessibilityInfo.addEventListener('screenReaderChanged', (on) => {
            screenReader.current = on;
        });
        // A removal still held when the app leaves the screen is sent now, so a deleted item never comes back.
        const app = AppState.addEventListener('change', (state) => {
            if (state !== 'active') void flush();
        });
        return () => {
            reader.remove();
            app.remove();
            void flush();
        };
    }, [flush]);

    const hidden = useMemo(() => [...(view.held ? [view.held.item] : []), ...view.sending], [view.held, view.sending]);
    return { message: view.held?.message ?? null, hidden, failure: view.failure, defer, undo, flush, retry, dismissFailure };
}
