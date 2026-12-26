// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { View } from 'react-native';

import { a11yVisibility } from '@/ui/theme/a11y';

import type { RoomId } from './chipRoom';

interface ChipFit {
    collapsed: readonly RoomId[];
    report(id: RoomId, width: number): void;
    /** The row's width for chips; undefined until measured. */
    room?: number;
    /** What is left of it for the model chip, for a name that is cut rather than scrolled. */
    modelRoom?: number;
    /** And what the folder chip may take, for a long name to be cut to. */
    folderRoom?: number;
}

/** What the composer's chip row tells its chips: who shows an icon alone, and where to report full widths. */
export const ChipFitContext = createContext<ChipFit>({ collapsed: [], report: () => undefined });

export function useModelRoom(): number | undefined {
    return useContext(ChipFitContext).modelRoom;
}

export function useFolderRoom(): number | undefined {
    return useContext(ChipFitContext).folderRoom;
}

/** The width the chip row has, for a chip that must fit whole rather than scroll. */
export function useChipRoom(): number | undefined {
    return useContext(ChipFitContext).room;
}

export function useChipCollapsed(id: RoomId): boolean {
    return useContext(ChipFitContext).collapsed.includes(id);
}

/** An off-screen copy of a chip at its full width, so the row can tell what fits. */
export function ChipMeasure({ id, children }: { id: RoomId; children: ReactNode }) {
    const { report } = useContext(ChipFitContext);
    // A chip that unmounts (no meter yet) must stop counting.
    useEffect(() => () => report(id, 0), [id, report]);
    return (
        <View
            {...a11yVisibility({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })}
            pointerEvents="none"
            style={{ position: 'absolute', width: 4000, height: 0, overflow: 'hidden', flexDirection: 'row', alignItems: 'flex-start' }}
        >
            <View onLayout={(e) => report(id, e.nativeEvent.layout.width)}>{children}</View>
        </View>
    );
}
