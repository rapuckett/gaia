// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { EnterView } from './EnterView';
import { HeightPresence } from './HeightPresence';
import type { PresenceKind } from './spec';

export interface PresenceProps {
    show: boolean;
    /** `fade` by default; `slideUp` and `slideDown` also move 8 pt; `height` grows and collapses the line so what is below slides. */
    kind?: PresenceKind;
    style?: StyleProp<ViewStyle>;
    children?: ReactNode;
}

/** Shows its children with an enter animation and removes them with an exit one, never instantly; Reduce Motion makes both a short fade. */
export function Presence({ show, kind = 'fade', style, children }: PresenceProps) {
    if (kind === 'height') {
        return (
            <HeightPresence show={show} style={style}>
                {children}
            </HeightPresence>
        );
    }
    if (!show) return null;
    return (
        <EnterView kind={kind} style={style}>
            {children}
        </EnterView>
    );
}

Presence.takesStackGap = true;
