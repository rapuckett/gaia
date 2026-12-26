// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { SheetScrollContext } from '../overlays/sheetScroll';
import { ThemeProvider } from '../theme/ThemeProvider';
import { LockReason } from './locked';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describeNative('a lock reason in a sheet', () => {
    const sheet = () => ({ scrollTo: jest.fn(), reveal: jest.fn() });
    const tree = (handle: ReturnType<typeof sheet>, reason: string | null) => (
        <ThemeProvider>
            <SheetScrollContext.Provider value={handle}>
                <LockReason reason={reason} />
            </SheetScrollContext.Provider>
        </ThemeProvider>
    );

    it('asks the sheet to show it once it has grown in', async () => {
        const handle = sheet();
        const view = await render(tree(handle, null));
        await view.rerender(tree(handle, 'Needs your PC.'));
        expect(handle.reveal).not.toHaveBeenCalled();
        await act(async () => jest.advanceTimersByTime(1000));
        expect(handle.reveal).toHaveBeenCalledTimes(1);
    });

    it('asks nothing when the reason goes before it has grown', async () => {
        const handle = sheet();
        const view = await render(tree(handle, 'Needs your PC.'));
        await view.rerender(tree(handle, null));
        await act(async () => jest.advanceTimersByTime(1000));
        expect(handle.reveal).not.toHaveBeenCalled();
    });
});
