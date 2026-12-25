// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { Measured, RemeasureContext, type Remeasure } from './Measured';

jest.unmock('./Measured');
const mockMeasure = jest.fn((tell: (...at: number[]) => void) => tell(0, 140, 300, 40));
jest.mock('react-native/Libraries/Components/View/View', () => {
    const { createElement, useImperativeHandle } = jest.requireActual('react');
    const View = ({ ref, ...props }: { ref?: unknown }) => {
        useImperativeHandle(ref, () => ({ measure: mockMeasure }));
        return createElement('View', props);
    };
    return { __esModule: true, default: View };
});

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('a part of the preview', () => {
    afterEach(() => jest.restoreAllMocks());

    it('is measured again in a browser when another part grew above it, and no longer once it is gone', async () => {
        jest.replaceProperty(Platform, 'OS', 'web');
        const parts: Remeasure = new Set();
        const onMeasured = jest.fn();
        const view = await render(
            <RemeasureContext.Provider value={parts}>
                <Measured onMeasured={onMeasured}>{null}</Measured>
            </RemeasureContext.Provider>,
        );
        parts.forEach((measure) => measure());
        expect(onMeasured).toHaveBeenCalledWith({ y: 140, height: 40 });
        await view.unmount();
        expect(parts.size).toBe(0);
    });

    it('is left to the phone to report elsewhere', async () => {
        const parts: Remeasure = new Set();
        await render(
            <RemeasureContext.Provider value={parts}>
                <Measured onMeasured={jest.fn()}>{null}</Measured>
            </RemeasureContext.Provider>,
        );
        expect(parts.size).toBe(0);
    });
});
