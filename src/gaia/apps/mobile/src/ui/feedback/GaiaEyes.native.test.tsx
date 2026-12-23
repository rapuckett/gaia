// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ThemeProvider } from '../theme/ThemeProvider';
import { eyesPlan } from './eyesPlan';
import { GaiaEyes } from './GaiaEyes';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describe('eyesPlan', () => {
    it('plays the idle greeting and reading loops, and turns amber only while waiting', () => {
        expect(eyesPlan('happy', false)).toMatchObject({ animation: 'happy', loop: false, still: false, tone: 'idle' });
        expect(eyesPlan('read', false)).toMatchObject({ animation: 'read', loop: true, tone: 'idle' });
        expect(eyesPlan('wait', false)).toMatchObject({ animation: 'wait', tone: 'waiting' });
    });

    it('is one still at the state\'s pose under Reduce Motion', () => {
        expect(eyesPlan('happy', true)).toMatchObject({ still: true, pose: 80 });
        expect(eyesPlan('wait', true)).toMatchObject({ still: true, tone: 'waiting' });
    });
});

describeNative('GaiaEyes', () => {
    it('is hidden from screen readers', async () => {
        await render(
            <ThemeProvider>
                <GaiaEyes state="happy" testID="eyes" />
            </ThemeProvider>,
        );
        expect(screen.queryByTestId('eyes')).toBeNull();
        const hidden = screen.getByTestId('eyes', { includeHiddenElements: true });
        expect(hidden.props.accessibilityElementsHidden).toBe(true);
        expect(hidden.props.importantForAccessibility).toBe('no-hide-descendants');
    });
});
