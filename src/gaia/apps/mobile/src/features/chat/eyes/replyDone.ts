// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { LONGEST_MOOD_MS } from '@webui/utils/gaiaEyes';
import { create } from 'zustand';

interface ReplyDone {
    /** When the latest turn ended here (ms since epoch); 0 before any. */
    at: number;
}

/** The moment a turn ended in this app, so only a reply that just arrived plays GAIA's mood. */
export const useReplyDone = create<ReplyDone>(() => ({ at: 0 }));

export const markReplyDone = (at = Date.now()) => useReplyDone.setState({ at });

/** True while the reply that ended at `at` is still new enough to play its mood. */
export const replyIsFresh = (at: number, now = Date.now()) => at > 0 && now - at < LONGEST_MOOD_MS;
