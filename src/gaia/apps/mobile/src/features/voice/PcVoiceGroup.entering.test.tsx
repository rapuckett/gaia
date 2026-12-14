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

jest.mock('@/ui/motion/EnterView', () => ({ EnterView: 'EnterView' }));

describe('FadeInBlock', () => {
    it('fades in with a layout entering, except on Android, where it fades in through EnterView', async () => {
        const r = createRoot();
        await act(async () => r.render(<FadeInBlock testID="block">{null}</FadeInBlock>));
        const block = r.container.queryAll((i) => i.props.testID === 'block')[0];
        if (Platform.OS === 'android') {
            expect(block.type).toBe('EnterView');
            expect(block.props.kind).toBe('fade');
            expect(block.props.entering).toBeUndefined();
        } else {
            expect(block.props.entering).toBe('FadeIn');
            expect(block.props.exiting).toBe('FadeOut');
        }
    });
});
