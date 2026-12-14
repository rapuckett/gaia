// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from 'react';
import { Platform } from 'react-native';
import { createRoot } from 'test-renderer';

import { FadeInBlock } from './PcVoiceGroup';

jest.mock('react-native-reanimated', () => {
    // A host element, so the props stay readable on web too (react-native-web's View drops unknown ones).
    const { createElement } = jest.requireActual('react');
    const fade = (name: string) => ({ duration: () => ({ reduceMotion: () => name }) });
    return {
        __esModule: true,
        default: { View: (p: object) => createElement('AnimatedView', p) },
        FadeIn: fade('FadeIn'),
        FadeOut: fade('FadeOut'),
        ReduceMotion: { Never: 'never' },
        useReducedMotion: () => false,
    };
});

describe('FadeInBlock', () => {
    it('fades in except on Android, where an entering fade can stick at opacity 0; it always fades out', async () => {
        const r = createRoot();
        await act(async () => r.render(<FadeInBlock testID="block">{null}</FadeInBlock>));
        const block = r.container.queryAll((i) => i.props.testID === 'block')[0];
        expect(block.props.entering).toBe(Platform.OS === 'android' ? undefined : 'FadeIn');
        expect(block.props.exiting).toBe('FadeOut');
    });
});
