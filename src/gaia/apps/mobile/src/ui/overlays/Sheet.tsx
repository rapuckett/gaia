// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import { NavigationContext } from 'expo-router/build/react-navigation/native/index';
import { useParentSheet, useSheetScope } from './SheetHost';
import { sheetStore } from './sheetStore';
import { ExactText } from '../text/exactText';

/** 'blur' when the sheet's screen lost focus; unset when the user closed it (handle, scrim, back, a button). */
export type SheetCloseReason = 'blur';

export interface SheetProps {
    open: boolean;
    onClose: (reason?: SheetCloseReason) => void;
    title?: string;
    /** The title is a file name: two lines at most, and the body starts with the whole name when they can't hold it. */
    fileTitle?: boolean;
    children?: ReactNode;
    footer?: ReactNode;
    /** Whether the handle, the scrim, Android back and the escape gesture close it. Default true. */
    dismissible?: boolean;
    scrollTestID?: string;
    scrollToEnd?: boolean;
    /** Shows the app's header tag, when there is one. Default true. */
    tagged?: boolean;
    /** Caps how far the title grows with the system text size. */
    maxScale?: number;
    /** Shows over a sheet already open here instead of waiting for it to close: for a question that sheet's own action waits on. */
    over?: boolean;
    /** Who opened it, for one that must tell its own sheet from any other over it. */
    owner?: string;
}

// Renders nothing in place: the content shows in the SheetHost, one sheet at a time, except that a sheet opened from inside another shows over it.
export function Sheet({ open, onClose, title, fileTitle, children, footer, dismissible = true, scrollTestID, scrollToEnd, tagged = true, maxScale, over, owner }: SheetProps) {
    const id = useId();
    const scope = useSheetScope();
    const parent = useParentSheet();
    const exact = useContext(ExactText);
    useEffect(() => {
        if (open) sheetStore.present({ id, open: true, onClose, title, fileTitle, children, footer, dismissible, scrollTestID, scrollToEnd, tagged, maxScale, scope, parent, over, owner, exact });
        else sheetStore.release(id);
    });
    useEffect(() => () => sheetStore.release(id), [id]);
    // Outside a navigator (gallery, tests) there is no context and nothing to follow.
    const navigation = useContext(NavigationContext);
    const latest = useRef({ open, onClose });
    useEffect(() => {
        latest.current = { open, onClose };
    });
    // A sheet belongs to its screen: leaving the screen dismisses it, even a non-dismissible one, so it never covers another screen.
    useEffect(() => navigation?.addListener('blur', () => latest.current.open && latest.current.onClose('blur')), [navigation]);
    return null;
}
