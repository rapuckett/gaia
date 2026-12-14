// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from 'react';
import { Platform } from 'react-native';
import { createRoot } from 'test-renderer';

import { JumpButton } from './JumpButton';

const mockMotion = { reduced: false };
jest.mock('react-native-reanimated', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the preset's react-native, as jest.setup.js uses
    const { View } = require('react-native');
    return {
        __esModule: true,
        default: { View: (p: object) => <View testID="jump-motion" {...p} /> },
        FadeInDown: 'FadeInDown',
        FadeOut: 'FadeOut',
        FadeOutDown: 'FadeOutDown',
        useReducedMotion: () => mockMotion.reduced,
    };
});
jest.mock('@/i18n/useT', () => ({ useT: () => (key: string) => key }));
jest.mock('@/ui/icons', () => ({ ArrowDown: 'ArrowDown' }));
jest.mock('@/ui', () => ({ IconButton: 'IconButton', PRESSABLE_MIN_SIZE: 44 }));

describe('JumpButton motion', () => {
    it('slides in except on Android, where an entering fade can stick at opacity 0; it always animates out', async () => {
        const r = createRoot();
        await act(async () => r.render(<JumpButton visible onPress={jest.fn()} areaHeight={400} />));
        const motion = r.container.queryAll((i) => i.props.testID === 'jump-motion')[0];
        expect(motion.props.entering).toBe(Platform.OS === 'android' ? undefined : 'FadeInDown');
        expect(motion.props.exiting).toBe('FadeOutDown');
        expect(r.container.queryAll((i) => i.props.testID === 'jump-to-bottom').length).toBeGreaterThan(0);
    });
});
