// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ThemeProvider } from '@/ui';

import { VoiceShape, type ShapeState } from './VoiceShape';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const mockMotion = { reduced: false, repeats: 0 };

jest.mock('react-native-reanimated', () => {
    // The web project maps react-native to react-native-web only through require.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    return {
        __esModule: true,
        default: { View },
        Easing: { linear: undefined },
        cancelAnimation: () => undefined,
        useAnimatedStyle: () => ({}),
        useReducedMotion: () => mockMotion.reduced,
        useSharedValue: (value: unknown) => ({ value }),
        withRepeat: (value: unknown) => {
            mockMotion.repeats += 1;
            return value;
        },
        withTiming: (value: unknown) => value,
    };
});

function shape(state: ShapeState) {
    return render(
        <ThemeProvider>
            <VoiceShape state={state} level={{ value: 0.5 } as never} />
        </ThemeProvider>,
    );
}

describeNative('the voice shape', () => {
    beforeEach(() => {
        mockMotion.repeats = 0;
    });

    it.each(['warming', 'thinking'] as const)('spins while %s', async (state) => {
        mockMotion.reduced = false;
        await shape(state);
        expect(mockMotion.repeats).toBe(1);
    });

    it.each(['warming', 'listening', 'thinking', 'speaking', 'paused'] as const)('holds still under Reduce Motion while %s, and still shows the state', async (state) => {
        mockMotion.reduced = true;
        const { getByTestId } = await shape(state);
        expect(mockMotion.repeats).toBe(0);
        expect(getByTestId(`voice-shape-${state}`, { includeHiddenElements: true })).toBeTruthy();
    });
});
