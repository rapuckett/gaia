// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Dimensions, Platform, type ScaledSize } from 'react-native';

import { fontScaleParam, overrideFontScale } from './webFontScale';

const itNative = Platform.OS === 'web' ? it.skip : it;

describe('the web gallery large-text switch', () => {
    it('reads a positive ?fontScale= and ignores anything else', () => {
        expect(fontScaleParam('?fontScale=2')).toBe(2);
        expect(fontScaleParam('?scene=chat&fontScale=1.5')).toBe(1.5);
        expect(fontScaleParam('')).toBeNull();
        expect(fontScaleParam('?fontScale=big')).toBeNull();
        expect(fontScaleParam('?fontScale=0')).toBeNull();
        expect(fontScaleParam('?fontScale=-1')).toBeNull();
    });

    // Dimensions.set (to fire a change) works only outside a browser.
    itNative('makes Dimensions and its change events report the chosen size', () => {
        overrideFontScale(2);
        expect(Dimensions.get('window').fontScale).toBe(2);
        expect(Dimensions.get('screen').fontScale).toBe(2);
        expect(Dimensions.get('window')).toBe(Dimensions.get('window'));
        const seen: number[] = [];
        const sub = Dimensions.addEventListener('change', ({ window }: { window: ScaledSize }) => seen.push(window.fontScale));
        const { window, screen } = { window: Dimensions.get('window'), screen: Dimensions.get('screen') };
        Dimensions.set({ window: { ...window, width: window.width + 10, fontScale: 1 }, screen: { ...screen, fontScale: 1 } });
        expect(seen).toEqual([2]);
        sub.remove();
        Dimensions.set({ window: { ...window, width: window.width + 20, fontScale: 1 }, screen: { ...screen, fontScale: 1 } });
        expect(seen).toEqual([2]);
    });
});
