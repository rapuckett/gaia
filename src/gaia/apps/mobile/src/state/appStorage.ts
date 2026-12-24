// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

let held: Map<string, string> | null = null;

/**
 * AsyncStorage for everything the app keeps that is not one of the phone's own settings. While it is held, reads and
 * writes go to memory: nothing saved is seen and nothing is kept. `demoIsolation.test.ts` fails on a new direct importer.
 */
export const appStorage = {
    getItem: async (key: string): Promise<string | null> => (held ? (held.get(key) ?? null) : AsyncStorage.getItem(key)),
    setItem: async (key: string, value: string): Promise<void> => {
        if (held) held.set(key, value);
        else await AsyncStorage.setItem(key, value);
    },
    removeItem: async (key: string): Promise<void> => {
        if (held) held.delete(key);
        else await AsyncStorage.removeItem(key);
    },
};

export function holdAppStorage(): void {
    held = new Map();
}

export function releaseAppStorage(): void {
    held = null;
}
