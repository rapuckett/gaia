// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

/** Keys earlier versions saved and nothing reads any more. */
export const RETIRED_KEYS = ['gaia:browse-without-pc'];

/** The same, for keys that had one entry per PC. */
const RETIRED_PREFIXES = ['gaia:draft:new-chat:'];

export function removeRetiredKeys(): Promise<void> {
    return AsyncStorage.getAllKeys()
        .then((keys) => AsyncStorage.multiRemove([...RETIRED_KEYS, ...keys.filter((key) => RETIRED_PREFIXES.some((prefix) => key.startsWith(prefix)))]))
        .catch((err: unknown) => console.warn('Could not remove settings this version no longer uses; tried again at the next launch', err));
}
