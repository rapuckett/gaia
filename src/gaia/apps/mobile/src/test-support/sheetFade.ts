// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from '@testing-library/react-native';

import { motion } from '@/ui/tokens/generated';

/** Lets a sheet that was just closed finish fading out, on real or fake timers: its page stays covered until it has left. */
export async function sheetsLeave() {
    const fake = (setTimeout as unknown as { clock?: unknown }).clock !== undefined;
    await act(async () => {
        if (fake) jest.advanceTimersByTime(motion.duration.Fast);
        else await new Promise((resolve) => setTimeout(resolve, motion.duration.Fast + 30));
    });
}
