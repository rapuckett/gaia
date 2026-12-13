// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, Text } from 'react-native';

import { ThemeProvider, useTheme } from '@/ui';
import { useAppearance } from '@/ui/theme/appearanceStore';
import { MicModal } from './MicModal';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

function Probe() {
    return <Text testID="bg">{useTheme().colors.bgPrimary}</Text>;
}

describeNative('MicModal', () => {
    afterEach(async () => {
        await act(async () => useAppearance.getState().reset());
    });

    it('paints the dark theme background and closes on Android back', async () => {
        await act(async () => useAppearance.getState().setScheme('dark'));
        const onClose = jest.fn();
        const wrapper = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;
        await render(
            <>
                <Probe />
                <MicModal onClose={onClose}>
                    <Text>card</Text>
                </MicModal>
            </>,
            { wrapper },
        );
        expect(screen.getByTestId('mic-modal').props.style).toMatchObject({ backgroundColor: screen.getByTestId('bg').props.children });
        expect(screen.getByTestId('mic-modal').props.accessibilityViewIsModal).toBe(true);
        let node = screen.getByTestId('mic-modal').parent;
        while (node && !node.props.onRequestClose) node = node.parent;
        await act(async () => node?.props.onRequestClose());
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes on the screen reader escape gesture', async () => {
        const onClose = jest.fn();
        await render(<MicModal onClose={onClose}><Text>card</Text></MicModal>, { wrapper: ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider> });
        await act(async () => screen.getByTestId('mic-modal').props.onAccessibilityEscape());
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
