// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

interface NewChatResetState {
    /** Bumped when New chat is chosen while the new-chat screen is already open. */
    count: number;
    request(): void;
}

export const useNewChatReset = create<NewChatResetState>((set) => ({
    count: 0,
    request: () => set((s) => ({ count: s.count + 1 })),
}));
