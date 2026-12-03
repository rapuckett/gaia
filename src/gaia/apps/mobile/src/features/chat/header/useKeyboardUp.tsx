// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext } from 'react';
import { useKeyboardState } from 'react-native-keyboard-controller';

/** Lets the web gallery, which has no soft keyboard, show the keyboard-up state. */
export const KeyboardUpOverride = createContext<boolean | null>(null);

export function useKeyboardUp(): boolean {
    const forced = useContext(KeyboardUpOverride);
    const real = useKeyboardState((k) => k.isVisible);
    return forced ?? real;
}
