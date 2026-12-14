// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act } from 'react';
import { Platform } from 'react-native';
import { createRoot } from 'test-renderer';

import { FadeInBlock } from './PcVoiceGroup';

jest.mock('react-native-reanimated', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the preset's react-native, as jest.setup.js uses
    const { View } = require('react-native');
    const fade = (name: string) => ({ duration: () => ({ reduceMotion: () => name }) });
    return {
        __esModule: true,
        default: { View: (p: object) => <View {...p} /> },
        FadeIn: fade('FadeIn'),
        FadeOut: fade('FadeOut'),
        ReduceMotion: { Never: 'never' },
        useReducedMotion: () => false,
    };
});

describe('FadeInBlock', () => {
    it('fades in except on Android, where an entering fade can stick at opacity 0; it always fades out', async () => {
        const r = createRoot();
        await act(async () => r.render(<FadeInBlock testID="block" />));
        const block = r.container.queryAll((i) => i.props.testID === 'block')[0];
        expect(block.props.entering).toBe(Platform.OS === 'android' ? undefined : 'FadeIn');
        expect(block.props.exiting).toBe('FadeOut');
    });
});
