// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { ResourceUsage } from '@webui/types';
import type { Tile } from '@webui/utils/resourceTiles.core';

import { warningsFirst } from './resourceOrder';

const tile = (kind: Tile['kind'], over: Partial<Tile> = {}): Tile => ({ key: kind, kind, tone: 'cpu', label: kind, value: '1', tip: [], history: [], ...over });
const usage = (over: Partial<ResourceUsage> = {}): ResourceUsage => ({ interval_ms: 1000, ready: true, ...over });
const kinds = (tiles: Tile[]) => tiles.map((t) => t.kind);

describe('warningsFirst', () => {
    const row = [tile('cpu'), tile('memory'), tile('power'), tile('temp', { warn: true }), tile('speed')];

    it('moves a slowing temperature and a battery power tile to the front, in their own order', () => {
        expect(kinds(warningsFirst(row, usage({ on_battery: true })))).toEqual(['power', 'temp', 'cpu', 'memory', 'speed']);
    });

    it('keeps the user order when nothing warns', () => {
        expect(kinds(warningsFirst([tile('cpu'), tile('power'), tile('temp')], usage({ on_battery: false })))).toEqual(['cpu', 'power', 'temp']);
    });
});
