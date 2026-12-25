// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';

export interface AppStorage {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
}

const device: AppStorage = {
    getItem: (key) => AsyncStorage.getItem(key),
    setItem: (key, value) => AsyncStorage.setItem(key, value),
    removeItem: (key) => AsyncStorage.removeItem(key),
};

function memory(): AppStorage {
    const kept = new Map<string, string>();
    return {
        getItem: async (key) => kept.get(key) ?? null,
        setItem: async (key, value) => void kept.set(key, value),
        removeItem: async (key) => void kept.delete(key),
    };
}

let current = device;
let waiting: (() => void)[] = [];
/** A new one each time the demo begins or ends. */
let visit = {};

/** The storage in use now. Work that awaits anything before it writes takes this when it starts, and writes there. */
export const storageSide = (): AppStorage => current;

/** Taken when work begins; false once the demo has begun or ended since, so what came of it belongs to the other side. */
export function sameSide(): () => boolean {
    const mine = visit;
    return () => mine === visit;
}

/** `run`, made silent once the demo has begun or ended since. */
export function onThisSide<A extends unknown[]>(run: (...args: A) => void): (...args: A) => void {
    const here = sameSide();
    return (...args) => {
        if (here()) run(...args);
    };
}

/**
 * AsyncStorage for everything the app keeps that is not one of the phone's own settings. While it is held, reads and
 * writes go to memory: nothing saved is seen and nothing is kept. `demoIsolation.test.ts` fails on a new direct importer.
 */
export const appStorage: AppStorage = {
    getItem: (key) => current.getItem(key),
    setItem: (key, value) => current.setItem(key, value),
    removeItem: (key) => current.removeItem(key),
};

/** Applies what came of work begun on `side`: now, after the hold when it began before it, never when it began in a hold that is over. */
export function settleOn(side: AppStorage, apply: () => void): void {
    if (side === current) apply();
    else if (side === device) waiting.push(apply);
}

/** The demo is ending: what clearing it sets off already belongs to neither side. */
export function leaveSide(): void {
    visit = {};
}

export function holdAppStorage(): void {
    visit = {};
    current = memory();
}

export function releaseAppStorage(): void {
    current = device;
    const due = waiting;
    waiting = [];
    for (const apply of due) apply();
}
