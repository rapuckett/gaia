// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';

import { ConfirmSheet } from './ConfirmSheet';

jest.mock('@/ui', () => ({ Button: () => null, Stack: () => null, Text: () => null, Sheet: () => null }));
jest.mock('@/features/states/useNeedsPc', () => ({ useNeedsPc: () => ({ reason: '', away: false }) }));

describe('ConfirmSheet footer', () => {
    it('puts each button on its own full-width line that wraps a long label', () => {
        const sheet = ConfirmSheet({ open: true, title: 'T', confirmLabel: 'a'.repeat(80), cancelLabel: 'b'.repeat(80), onConfirm: jest.fn(), onCancel: jest.fn() });
        const stack = (sheet as ReactElement<{ footer: ReactNode }>).props.footer as ReactElement<{ children: ReactNode; flexDirection?: string }>;
        expect(isValidElement(stack) && (stack.type as { name?: string }).name).not.toBe('Row');
        const buttons = Children.toArray(stack.props.children) as ReactElement<{ full?: boolean; wrap?: boolean; testID?: string }>[];
        expect(buttons).toHaveLength(2);
        expect(buttons.map((b) => (b.props as { testID?: string }).testID)).toEqual(['confirm-ok', 'confirm-cancel']);
        for (const b of buttons) expect(b.props).toMatchObject({ full: true, wrap: true });
    });

    it.each([
        ['the action by default', {}, ['primary', 'secondary']],
        ['a deletion as dangerous', { danger: true }, ['danger', 'secondary']],
        ['Cancel when that is the safe choice', { safeCancel: true }, ['secondary', 'primary']],
    ])('marks %s, with the buttons in the same order', (_name, props, variants) => {
        const sheet = ConfirmSheet({ open: true, title: 'T', confirmLabel: 'Yes', cancelLabel: 'No', onConfirm: jest.fn(), onCancel: jest.fn(), ...props });
        const stack = (sheet as ReactElement<{ footer: ReactNode }>).props.footer as ReactElement<{ children: ReactNode }>;
        const buttons = Children.toArray(stack.props.children) as ReactElement<{ variant?: string; testID?: string }>[];
        expect(buttons.map((b) => b.props.testID)).toEqual(['confirm-ok', 'confirm-cancel']);
        expect(buttons.map((b) => b.props.variant)).toEqual(variants);
    });
});
