// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';
import { useCallback, useContext, useEffect, useRef, type ComponentRef, type RefObject } from 'react';
import type { TextInput } from 'react-native';

import { hardwareKeyboardInUse } from '@/platform/hardwareKeyboard';
import { sheetStore } from '@/ui/overlays/sheetStore';

function sheetUp(): boolean {
    const { active, queue } = sheetStore.getState();
    return !!active || queue.length > 0;
}

/**
 * Puts the cursor back in the message box as the PC does: when it shows, after a send, once a reply ends and once a sheet closes.
 * Only while a hardware keyboard is in use (a physical key was pressed): on a touch-only phone a focus would raise the on-screen keyboard.
 * Returns the refocus, for the send.
 */
export function useKeyboardRefocus(field: RefObject<ComponentRef<typeof TextInput> | null>, running: boolean): () => void {
    // Outside a navigator (gallery, tests) the box is always the screen on show.
    const navigation = useContext(NavigationContext);
    const refocus = useCallback(() => {
        if (!hardwareKeyboardInUse() || sheetUp() || (navigation && !navigation.isFocused())) return;
        field.current?.focus();
    }, [field, navigation]);

    useEffect(() => {
        refocus();
    }, [refocus]);

    const wasRunning = useRef(running);
    useEffect(() => {
        if (wasRunning.current && !running) refocus();
        wasRunning.current = running;
    }, [running, refocus]);

    useEffect(() => {
        let up = sheetUp();
        return sheetStore.subscribe(() => {
            const now = sheetUp();
            if (up && !now) refocus();
            up = now;
        });
    }, [refocus]);

    return refocus;
}
