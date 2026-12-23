// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { readFileSync } from 'fs';
import { join } from 'path';

import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Keyboard, Platform, Text as RNText } from 'react-native';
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
let announce: jest.SpyInstance;
beforeEach(() => {
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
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

    it('announces a title that changes within a step once, and leaves focus alone', async () => {
        const { rerender } = await render(<SetupHead key="test" title="Trying everything" eyes={{ phase: 'think' }} />, { wrapper: wrap });
        await act(async () => undefined);
        announce.mockClear();
        await rerender(<SetupHead key="test" title="Everything works" eyes={{ mood: 'happy' }} />);
        expect(announce).toHaveBeenCalledTimes(1);
        expect(announce).toHaveBeenCalledWith('Everything works');
        expect(focusNode).toHaveBeenCalledTimes(1);
        await rerender(<SetupHead key="ready" title="Hello" eyes={{ mood: 'greet' }} />);
        expect(focusNode).toHaveBeenCalledTimes(2);
    });

    it('shows the new title after it changes', async () => {
        const { rerender } = await render(<SetupHead title="Checking" eyes={{ phase: 'read' }} />, { wrapper: wrap });
        await rerender(<SetupHead title="Checked" eyes={{ mood: 'happy' }} />);
        expect(screen.getByText('Checked')).toBeTruthy();
        expect(screen.queryByText('Checking')).toBeNull();
    });

    it('holds the eyes still under Reduce Motion', async () => {
        jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(true);
        await render(<SetupHead title="Hello" eyes={{ mood: 'greet' }} />, { wrapper: wrap });
        expect(screen.getByText('still')).toBeTruthy();
    });
});

describeNative('StepHead lede', () => {
    // noPopIn counts only Notice, ScreenBanner, InlineError and Chip, so it does not see a bare lede Text.
    it('sits inside Presence and Swap, so it never pops in or out', () => {
        const source = readFileSync(join(__dirname, 'SetupHead.tsx'), 'utf8');
        expect(source).toMatch(/<Presence show=\{!!head\.lede\} kind="height">\s*<Swap keyed=\{head\.lede \?\? ''\}>\s*<Text tone="secondary">/);
    });
});
