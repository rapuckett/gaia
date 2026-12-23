// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useKeyboardState } from 'react-native-keyboard-controller';

export function useKeyboardUp(): boolean {
    return useKeyboardState((k) => k.isVisible);
}
