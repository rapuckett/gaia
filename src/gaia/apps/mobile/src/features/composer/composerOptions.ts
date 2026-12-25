// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageRef } from '@webui/i18n/registry';

/** The chat options the + menu offers; a missing one is not offered in this box. */
export interface ComposerOptions {
    research?: {
        on: boolean;
        onChange(on: boolean): void;
        /** Why Research can't be used in this chat; the row is off and a tap says so. */
        unavailable?: string;
    };
    /** A new chat can switch the internet; an open chat reads it and points at the chat details. */
    internet?: { kind: 'switch'; on: boolean; onChange(on: boolean): void } | { kind: 'chat'; sessionId: string; onDetails(): void };
    /** A new chat can be private: not saved to memory, not even its first message. A tap on a disabled row says why, from `note`. */
    private?: { on: boolean; onChange(on: boolean): void; disabled?: boolean; note?: string; memory?: 'on' | 'off' | 'unknown' };
    /** Where the chat runs, for the "Runs on" row, or only the model when the PC can't say where; pressing it opens Settings › Run mode. */
    runsOn?: { place: string | MessageRef; onOpen(): void } | { place: null; model: string; onOpen(): void };
}
