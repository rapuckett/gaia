// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

/**
 * Sends a one-model download through `send`, with the person's yes where the PC asks for one.
 * Resolves false when they say no.
 */
export type SendAsking = (send: (acknowledgeLowDisk: boolean) => Promise<unknown>) => Promise<boolean>;

/** For a caller that never downloads: the PC's question stays an error. */
export const sendOnce: SendAsking = async (send) => {
    await send(false);
    return true;
};
