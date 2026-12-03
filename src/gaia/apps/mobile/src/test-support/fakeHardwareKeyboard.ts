// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { setHardwareKeyboardSource, type HardwareKey, type HardwareKeyboardNative } from '@/platform/hardwareKeyboard';

/** The hardware keyboard module in memory. Like the real one, keys arrive only while JavaScript captures them. */
export function fakeHardwareKeyboard({ attached = false }: { attached?: boolean } = {}) {
    let isAttached = attached;
    let capturing = false;
    const changes = new Set<(e: { attached: boolean }) => void>();
    const keys = new Set<(e: { key: HardwareKey }) => void>();
    const native = {
        isAttached: () => isAttached,
        setCapturing: (on: boolean) => {
            capturing = on;
        },
        addListener(event: 'onChange' | 'onKey', listener: (e: never) => void) {
            const set = (event === 'onChange' ? changes : keys) as Set<(e: never) => void>;
            set.add(listener);
            return { remove: () => void set.delete(listener) };
        },
    } as HardwareKeyboardNative;
    setHardwareKeyboardSource(native);
    const setAttached = (now: boolean) => {
        isAttached = now;
        changes.forEach((l) => l({ attached: now }));
    };
    return {
        attach: () => setAttached(true),
        detach: () => setAttached(false),
        /** Presses a key; false when nothing captured it, as the platform would then give it to the views. */
        press(key: HardwareKey): boolean {
            if (!capturing || !isAttached) return false;
            keys.forEach((l) => l({ key }));
            return true;
        },
        get capturing() {
            return capturing;
        },
        restore: () => setHardwareKeyboardSource(null),
    };
}
