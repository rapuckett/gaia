// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

/** The document open over a chat: one at a time, since each card opens its own screen. */
interface OpenDocumentState {
    target: { sessionId: string; path: string } | null;
    open(sessionId: string, path: string): void;
    close(): void;
}

export const useOpenDocument = create<OpenDocumentState>((set) => ({
    target: null,
    open: (sessionId, path) => set({ target: { sessionId, path } }),
    close: () => set({ target: null }),
}));
