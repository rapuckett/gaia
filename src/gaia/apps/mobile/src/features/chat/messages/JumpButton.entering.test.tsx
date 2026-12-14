// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from 'react';
import { Platform } from 'react-native';
import { createRoot } from 'test-renderer';

import { JumpButton } from './JumpButton';

const mockMotion = { reduced: false };
jest.mock('react-native-reanimated', () => {
    // A host element, so the props stay readable on web too (react-native-web's View drops unknown ones).
    const { createElement } = jest.requireActual('react');
    return {
        __esModule: true,
        default: { View: (p: object) => createElement('AnimatedView', { ...p, testID: 'jump-motion' }) },
        FadeInDown: 'FadeInDown',
        FadeOut: 'FadeOut',
        FadeOutDown: 'FadeOutDown',
        useReducedMotion: () => mockMotion.reduced,
    };
});
jest.mock('@/i18n/useT', () => ({ useT: () => (key: string) => key }));
jest.mock('@/ui/icons', () => ({ ArrowDown: 'ArrowDown' }));
jest.mock('@/ui', () => ({ IconButton: 'IconButton', PRESSABLE_MIN_SIZE: 44 }));
jest.mock('@/ui/motion/EnterView', () => ({ EnterView: 'EnterView' }));

describe('JumpButton motion', () => {
    it('slides in with a layout entering, except on Android, where it slides in through EnterView', async () => {
        const r = createRoot();
        await act(async () => r.render(<JumpButton visible onPress={jest.fn()} areaHeight={400} />));
        const button = r.container.queryAll((i) => i.props.testID === 'jump-to-bottom')[0];
        expect(button).toBeDefined();
        const motion = r.container.queryAll((i) => i.props.testID === 'jump-motion')[0];
        if (Platform.OS === 'android') {
            expect(motion).toBeUndefined();
            expect(button.parent?.type).toBe('EnterView');
            expect(button.parent?.props.kind).toBe('slideDown');
        } else {
            expect(motion.props.entering).toBe('FadeInDown');
            expect(motion.props.exiting).toBe('FadeOutDown');
        }
    });
});
