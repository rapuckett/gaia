// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { Platform, TouchableOpacity, type GestureResponderEvent, type ViewStyle } from 'react-native';
import { KeyboardToolbar } from 'react-native-keyboard-controller';
import { useT } from '@/i18n/useT';

/** The toolbar's own height, so a screen can keep its Save button above it. */
export const NUMBER_PAD_DONE_BAR_HEIGHT = 42;

let focused = false;
const listeners = new Set<() => void>();

/** The iOS number and decimal pads have no return key; a field on one calls this from focus and blur. */
export function setNumberPadFocused(next: boolean): void {
    if (focused === next) return;
    focused = next;
    listeners.forEach((l) => l());
}

export function isNumberPad(keyboardType: string | undefined): boolean {
    return Platform.OS === 'ios' && (keyboardType === 'number-pad' || keyboardType === 'decimal-pad');
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

interface DoneButtonProps {
    children?: ReactNode;
    onPress: (event: GestureResponderEvent) => void;
    style?: ViewStyle;
    testID: string;
}

/** Mounted once under the app's KeyboardProvider; shows a Done bar above the iOS number pad while such a field has focus. */
export function NumberPadDoneBar() {
    const t = useT();
    const shown = useSyncExternalStore(subscribe, () => focused, () => false);
    const label = t('mobileApp.keyboard.done');
    const button = useMemo(
        () =>
            function DoneButton({ children, onPress, style, testID }: DoneButtonProps) {
                return (
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} style={style} testID={testID} onPress={onPress}>
                        {children}
                    </TouchableOpacity>
                );
            },
        [label],
    );
    if (Platform.OS !== 'ios' || !shown) return null;
    return <KeyboardToolbar showArrows={false} doneText={label} button={button as never} />;
}
