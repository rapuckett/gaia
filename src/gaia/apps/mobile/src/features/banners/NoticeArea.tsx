// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';

import { VScrollFade } from '@/ui';

const MAX_FRACTION = 0.4;

/**
 * The notices above the message box: past 40% of the height the screen has for its body and footer (less with the
 * keyboard up) they scroll in place, so the box is never pushed out.
 */
export function NoticeArea({ room, children }: { room: number; children: ReactNode }) {
    const { height } = useWindowDimensions();
    return (
        <VScrollFade maxHeight={Math.floor((room > 0 ? room : height) * MAX_FRACTION)} style={{ flexShrink: 1, minHeight: 0 }} keyboardShouldPersistTaps="handled" testID="notice-area">
            {children}
        </VScrollFade>
    );
}
