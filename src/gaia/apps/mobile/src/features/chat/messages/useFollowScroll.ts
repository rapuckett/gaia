// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

import { drawerDiag } from '@/features/diagnostics/drawerDiag';

/** Within this many points of the newest message the list keeps following it. */
export const FOLLOW_PX = 24;
/**
 * The jump button's row opens once the reader is this far from the newest message (the web's 200) and closes only when
 * they are back at it, so it can't flicker around one point.
 */
export const JUMP_PX = 200;

/**
 * For an inverted list, whose offset is the distance from the newest message.
 * Follows while the reader is at the bottom and lets go once they scroll up.
 * One list serves every chat, so another `chatId` starts again at its newest message. It isn't remounted for that:
 * a removed list stays on screen while its rows' exit animations run.
 */
export function useFollowScroll<T>(chatId?: string) {
    const listRef = useRef<FlatList<T>>(null);
    const [following, setFollowing] = useState(true);
    const [showJump, setShowJump] = useState(false);
    const [chat, setChat] = useState(chatId);
    if (chat !== chatId) {
        setChat(chatId);
        setFollowing(true);
        setShowJump(false);
    }

    // Set by a tap on the button: the scroll it starts passes points that would open the row again.
    const jumping = useRef(false);
    const distance = useRef(0);
    const scrolledFor = useRef(chatId);
    useLayoutEffect(() => {
        if (scrolledFor.current === chatId) return;
        scrolledFor.current = chatId;
        jumping.current = false;
        distance.current = 0;
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
    }, [chatId]);

    const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const at = event.nativeEvent.contentOffset.y;
        distance.current = at;
        setFollowing(at <= FOLLOW_PX);
        if (at <= FOLLOW_PX) {
            jumping.current = false;
            setShowJump(false);
        } else if (at > JUMP_PX && !jumping.current) {
            setShowJump(true);
        }
    }, []);

    // A finger, or the scroll coming to rest, ends a jump that stopped short.
    const onScrollSettled = useCallback(() => {
        jumping.current = false;
        if (distance.current > JUMP_PX) setShowJump(true);
    }, []);

    const jumpToBottom = useCallback(() => {
        drawerDiag('jump-to-bottom');
        jumping.current = true;
        setShowJump(false);
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
    }, []);

    return { listRef, following, showJump, onScroll, onScrollSettled, jumpToBottom };
}
