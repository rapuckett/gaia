// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { describe, it, expect } from 'vitest';
import { remarkNumericColumns } from '../remarkNumericColumns';

const cell = (value: string) => ({ type: 'tableCell', children: [{ type: 'text', value }] });
const row = (...values: string[]) => ({ type: 'tableRow', children: values.map(cell) });

describe('remarkNumericColumns', () => {
    it('marks a numbers column header and cells together, and leaves prose columns alone', () => {
        const table = { type: 'table', align: [null, null], children: [row('Name', 'Total'), row('A', '9800'), row('B', '7,900')] };
        remarkNumericColumns()({ type: 'root', children: [table] });
        const classes = table.children.map((r) => r.children.map((c) => (c as { data?: { hProperties?: { className?: string } } }).data?.hProperties?.className));
        expect(classes).toEqual([[undefined, 'is-numeric'], [undefined, 'is-numeric'], [undefined, 'is-numeric']]);
    });
});
