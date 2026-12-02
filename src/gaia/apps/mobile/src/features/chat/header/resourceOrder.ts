// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ResourceUsage } from '@webui/types';
import type { Tile } from '@webui/utils/resourceTiles.core';

/** A tile that needs attention: the PC is slowing to cool off, or running on battery. */
export function isWarning(tile: Tile, usage: ResourceUsage | undefined): boolean {
    return tile.warn === true || (tile.kind === 'power' && usage?.on_battery === true);
}

/** Warning tiles first, so a sideways scroll never hides one; every other tile keeps its order. */
export function warningsFirst(tiles: Tile[], usage: ResourceUsage | undefined): Tile[] {
    return [...tiles.filter((t) => isWarning(t, usage)), ...tiles.filter((t) => !isWarning(t, usage))];
}
