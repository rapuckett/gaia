// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useSyncExternalStore } from 'react';
import { TextInput, type EventSubscription } from 'react-native';

import { hardwareKeyboard, type HardwareKey, type HardwareKeyboardNative } from '../../modules/gaia-hardware-keyboard';

export type { HardwareKey, HardwareKeyboardNative };

let source: HardwareKeyboardNative | null = hardwareKeyboard();
let attached = false;
let changes: EventSubscription | null = null;
let keys: EventSubscription | null = null;
const watchers = new Set<() => void>();
const keyListeners = new Set<(key: HardwareKey) => void>();

function textFieldFocused(): boolean {
    // react-native-web names it currentlyFocusedField.
    const state = TextInput.State as { currentlyFocusedInput?: () => unknown; currentlyFocusedField?: () => unknown };
    if (state.currentlyFocusedInput) return state.currentlyFocusedInput() != null;
    return state.currentlyFocusedField?.() != null;
}

function watch() {
    if (changes || !source) return;
    attached = source.isAttached();
    changes = source.addListener('onChange', (e) => {
        attached = e.attached;
        watchers.forEach((w) => w());
    });
}

function subscribe(watcher: () => void) {
    watch();
    watchers.add(watcher);
    return () => {
        watchers.delete(watcher);
    };
}

/** A physical keyboard is attached now; false on the web and in builds without the module. */
export function hardwareKeyboardAttached(): boolean {
    watch();
    return attached;
}

/** Whether a physical keyboard is attached, kept current as one connects or goes. */
export function useHardwareKeyboard(): boolean {
    return useSyncExternalStore(subscribe, hardwareKeyboardAttached, () => false);
}

/**
 * Hears the navigation keys of a hardware keyboard until the returned function is called; the keys are captured only while something listens.
 * A key pressed while a text field has focus belongs to the field and never arrives.
 */
export function onHardwareKey(listener: (key: HardwareKey) => void): () => void {
    const from = source;
    if (!from) return () => undefined;
    keyListeners.add(listener);
    if (!keys) {
        keys = from.addListener('onKey', (e) => {
            if (textFieldFocused()) return;
            [...keyListeners].forEach((l) => l(e.key));
        });
        from.setCapturing(true);
    }
    return () => {
        if (!keyListeners.delete(listener) || keyListeners.size > 0 || source !== from) return;
        from.setCapturing(false);
        keys?.remove();
        keys = null;
    };
}

/** Swaps the native module, for tests; drops every listener of the one before. */
export function setHardwareKeyboardSource(next: HardwareKeyboardNative | null): void {
    if (keys) source?.setCapturing(false);
    changes?.remove();
    keys?.remove();
    changes = null;
    keys = null;
    keyListeners.clear();
    source = next;
    attached = false;
    watch();
    watchers.forEach((w) => w());
}
