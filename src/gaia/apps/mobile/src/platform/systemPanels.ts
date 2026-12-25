// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSyncExternalStore } from 'react';
import { Alert, AppState, Platform, type AlertButton } from 'react-native';

/** Once the phone has had this long to show its question, the app being inactive says whether one is up. */
export const QUESTION_SHOWS_MS = 2000;

/** What the phone shows over the app. `inside`: drawn in the app itself, so the app coming back doesn't say it closed. */
interface Panel {
    inside: boolean;
    /** The app was left while it was up. */
    left: boolean;
}

let panels: readonly Panel[] = [];
// Counts what came over the app: whoever waits for something to be seen starts over at each new number.
let times = 0;
let away = false;
const listeners = new Set<() => void>();
let watching: { remove(): void } | null = null;

const isAway = () => AppState.currentState === 'background' || AppState.currentState === 'inactive';
const tell = () => listeners.forEach((listener) => listener());

function onAppState() {
    const now = isAway();
    if (now === away) return;
    away = now;
    if (now) {
        times += 1;
        panels.forEach((panel) => {
            panel.left = true;
        });
    } else panels = panels.filter((panel) => panel.inside);
    tell();
}

/** Follows the app only while something is up or someone asks. */
function watch() {
    const needed = panels.length > 0 || listeners.size > 0;
    if (needed && !watching) {
        away = isAway();
        watching = AppState.addEventListener('change', onAppState);
    } else if (!needed && watching) {
        watching.remove();
        watching = null;
    }
}

function open(inside: boolean): { close(): void } {
    const panel: Panel = { inside, left: false };
    panels = [...panels, panel];
    watch();
    tell();
    return {
        close: () => {
            if (!panels.includes(panel)) return;
            panels = panels.filter((it) => it !== panel);
            watch();
            tell();
        },
    };
}

/**
 * Shows a panel of the phone's own (share sheet, picker, camera, browser, print, mail) and marks the app as covered until it closes.
 * iOS draws these inside the app, which stays active; Android opens another app, so GAIA being active again means it closed.
 */
export async function whileSystemPanel<T>(show: () => Promise<T>): Promise<T> {
    if (Platform.OS === 'web') return show();
    times += 1;
    const panel = open(Platform.OS === 'ios');
    try {
        return await show();
    } finally {
        panel.close();
    }
}

/** Asks one of the phone's permission questions. One already answered shows nothing, so only the app going inactive starts anything over. */
export async function whileSystemQuestion<T>(ask: () => Promise<T>): Promise<T> {
    if (Platform.OS === 'web') return ask();
    const panel = open(false);
    const timer = setTimeout(panel.close, QUESTION_SHOWS_MS);
    try {
        return await ask();
    } finally {
        clearTimeout(timer);
        panel.close();
    }
}

/** The phone's own alert; it always closes by one of its buttons. */
export function systemAlert(title: string, message: string | undefined, buttons: AlertButton[]): void {
    times += 1;
    const panel = open(true);
    Alert.alert(
        title,
        message,
        buttons.map((button) => ({
            ...button,
            onPress: (value?: string) => {
                panel.close();
                (button.onPress as ((value?: string) => void) | undefined)?.(value);
            },
        })),
    );
}

/** The app was touched: a panel left up when the app was left can't be over it any more, though it never said it closed. */
export function appTouched(): void {
    if (!panels.some((panel) => panel.left)) return;
    panels = panels.filter((panel) => !panel.left);
    watch();
    tell();
}

function subscribe(onChange: () => void): () => void {
    listeners.add(onChange);
    watch();
    return () => {
        listeners.delete(onChange);
        watch();
    };
}

const panelUp = () => panels.length > 0;
const timesOver = () => times;

/** Whether a panel of the phone's is over the app, whether the app is inactive, and how many times either began. */
export function useSystemCover(): { panel: boolean; away: boolean; times: number } {
    return { panel: useSyncExternalStore(subscribe, panelUp), away: useSyncExternalStore(subscribe, isAway), times: useSyncExternalStore(subscribe, timesOver) };
}
