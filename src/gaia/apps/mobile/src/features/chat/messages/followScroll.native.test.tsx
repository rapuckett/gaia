// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, renderHook } from '@testing-library/react-native';
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

import { useFollowScroll } from './useFollowScroll';

const scrolledTo = (y: number) => ({ nativeEvent: { contentOffset: { x: 0, y } } }) as NativeSyntheticEvent<NativeScrollEvent>;

it('another chat opens at its newest message, following it and without the jump button', async () => {
    const { result, rerender } = await renderHook(({ chat }: { chat: string }) => useFollowScroll(chat), { initialProps: { chat: 'a' } });
    const scrollToOffset = jest.fn();
    result.current.listRef.current = { scrollToOffset } as unknown as FlatList<unknown>;
    await act(async () => result.current.onScroll(scrolledTo(900)));
    expect(result.current).toMatchObject({ following: false, showJump: true });

    await rerender({ chat: 'a' });
    expect(result.current).toMatchObject({ following: false, showJump: true });
    expect(scrollToOffset).not.toHaveBeenCalled();

    await rerender({ chat: 'b' });
    expect(result.current).toMatchObject({ following: true, showJump: false });
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
});
