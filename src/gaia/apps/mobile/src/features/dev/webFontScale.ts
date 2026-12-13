// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Dimensions, Platform, type ScaledSize } from 'react-native';

type Handler = (dims: { window: ScaledSize; screen: ScaledSize }) => void;
// react-native-web's Dimensions still has removeEventListener, which its useWindowDimensions calls.
interface Listeners {
    addEventListener(type: string, handler: Handler): { remove(): void };
    removeEventListener?(type: string, handler: Handler): void;
}

/** The `?fontScale=` of a page address, or null when absent or not a positive number. */
export function fontScaleParam(search: string): number | null {
    const raw = new URLSearchParams(search).get('fontScale');
    if (raw === null) return null;
    const scale = Number(raw);
    return Number.isFinite(scale) && scale > 0 ? scale : null;
}

/** Makes Dimensions (and so useWindowDimensions and PixelRatio.getFontScale) report `scale` as the text size, as a phone set to large text would. */
export function overrideFontScale(scale: number): void {
    const scaled = new WeakMap<ScaledSize, ScaledSize>();
    const withScale = (size: ScaledSize): ScaledSize => {
        let out = scaled.get(size);
        if (!out) {
            out = { ...size, fontScale: scale };
            scaled.set(size, out);
        }
        return out;
    };
    const get = Dimensions.get.bind(Dimensions);
    Dimensions.get = (dim) => withScale(get(dim));
    // A resize hands listeners fresh sizes that report 1 again.
    const events = Dimensions as unknown as Listeners;
    const wrapped = new WeakMap<Handler, Handler>();
    const add = events.addEventListener.bind(events);
    const remove = events.removeEventListener?.bind(events);
    events.addEventListener = (type, handler) => {
        const inner: Handler = (dims) => handler({ window: withScale(dims.window), screen: withScale(dims.screen) });
        wrapped.set(handler, inner);
        return add(type, inner);
    };
    if (remove) events.removeEventListener = (type, handler) => remove(type, wrapped.get(handler) ?? handler);
}

// The web gallery's large-text switch, for screenshots without a device: development builds only.
if (Platform.OS === 'web' && __DEV__ && typeof window !== 'undefined') {
    const scale = fontScaleParam(window.location.search);
    if (scale !== null) overrideFontScale(scale);
}
