// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react-native';
import * as SplashScreen from 'expo-splash-screen';

import { SPLASH_LIMIT_MS, useSplashHandOver } from './splash';

jest.mock('expo-splash-screen', () => ({ hide: jest.fn(), preventAutoHideAsync: jest.fn(async () => true) }));
const hide = jest.mocked(SplashScreen.hide);

describe('the native splash', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        hide.mockClear();
    });
    afterEach(() => jest.useRealTimers());
    const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

    it('stays until the first real screen is drawn', async () => {
        const { rerender } = await renderHook(({ ready }: { ready: boolean }) => useSplashHandOver(ready), { initialProps: { ready: false } });
        await pass(500);
        expect(hide).not.toHaveBeenCalled();
        await rerender({ ready: true });
        await pass(50);
        expect(hide).toHaveBeenCalledTimes(1);
    });

    it('goes anyway when nothing ever gets ready', async () => {
        await renderHook(() => useSplashHandOver(false));
        await pass(SPLASH_LIMIT_MS);
        expect(hide).toHaveBeenCalled();
    });
});
