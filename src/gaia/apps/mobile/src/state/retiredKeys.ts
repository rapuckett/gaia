// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

/** Keys earlier versions saved and nothing reads any more. */
export const RETIRED_KEYS = ['gaia:browse-without-pc'];

export function removeRetiredKeys(): Promise<void> {
    return AsyncStorage.multiRemove(RETIRED_KEYS).catch((err: unknown) => console.warn('Could not remove settings this version no longer uses; tried again at the next launch', err));
}
