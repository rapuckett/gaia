// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { Keyboard, Platform, Text as RNText } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { ThemeProvider } from '@/ui';

import { SetupHead } from './SetupHead';
import { focusNode } from './setupScroll';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

jest.mock('./setupScroll', () => ({ ...jest.requireActual('./setupScroll'), focusNode: jest.fn() }));
// The eyes' own animation is covered with GaiaEyes; here only what the head hands it.
jest.mock('@/features/chat/eyes/GaiaEyes', () => {
    const { createElement } = jest.requireActual('react');
    return { GaiaEyes: (p: { state: string; still?: boolean }) => createElement('Text', { testID: `eyes-${p.state}` }, p.still ? 'still' : 'plays') };
});

const wrap = ({ children }: { children: React.ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;

let handlers: Record<string, () => void>;
beforeEach(() => {
    handlers = {};
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: (e: unknown) => void) => {
        handlers[name] = () => fn({ endCoordinates: { height: 300 } });
        return { remove: () => undefined };
    }) as never);
    (focusNode as jest.Mock).mockClear();
});
afterEach(() => jest.restoreAllMocks());

describeNative('SetupHead', () => {
    it('shows the title as a header with the eyes acting out the step', async () => {
        await render(<SetupHead title="Checking your PC" eyes={{ phase: 'read' }}><RNText>Lede</RNText></SetupHead>, { wrapper: wrap });
        expect(screen.getByRole('header', { name: 'Checking your PC' })).toBeTruthy();
        expect(screen.getByTestId('eyes-read')).toBeTruthy();
        expect(screen.getByText('Lede')).toBeTruthy();
    });

    it('plays a mood on its eyes', async () => {
        await render(<SetupHead title="Hello" eyes={{ mood: 'greet' }} />, { wrapper: wrap });
        expect(screen.getByTestId('eyes-greet')).toBeTruthy();
    });

    it('folds the eyes away while the keyboard is up and brings them back when it leaves', async () => {
        await render(<SetupHead title="Your key" eyes={{ phase: 'wait' }} />, { wrapper: wrap });
        expect(screen.getByTestId('eyes-wait')).toBeTruthy();
        const show = handlers.keyboardWillShow ?? handlers.keyboardDidShow;
        const hide = handlers.keyboardWillHide ?? handlers.keyboardDidHide;
        await act(async () => show());
        expect(screen.queryByTestId('eyes-wait')).toBeNull();
        expect(screen.getByRole('header', { name: 'Your key' })).toBeTruthy();
        await act(async () => hide());
        expect(screen.getByTestId('eyes-wait')).toBeTruthy();
    });

    it('moves screen-reader focus to the title when a step appears, not when its eyes change', async () => {
        const { rerender } = await render(<SetupHead key="check" title="Checking" eyes={{ phase: 'read' }} />, { wrapper: wrap });
        expect(focusNode).toHaveBeenCalledTimes(1);
        expect((focusNode as jest.Mock).mock.calls[0][0]).toMatchObject({ props: { accessibilityRole: 'header', children: 'Checking' } });
        await rerender(<SetupHead key="check" title="Checked" eyes={{ mood: 'happy' }} />);
        expect(focusNode).toHaveBeenCalledTimes(1);
        await rerender(<SetupHead key="plan" title="Your setup" eyes={{ mood: 'happy' }} />);
        expect(focusNode).toHaveBeenCalledTimes(2);
    });

    it('holds the eyes still under Reduce Motion', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
        await render(<SetupHead title="Hello" eyes={{ mood: 'greet' }} />, { wrapper: wrap });
        expect(screen.getByText('still')).toBeTruthy();
    });
});
