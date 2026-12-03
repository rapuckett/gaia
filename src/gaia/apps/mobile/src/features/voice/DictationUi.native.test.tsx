// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { render } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import { ThemeProvider } from '@/ui';

import { DictateButton, LiveText } from './DictationUi';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('dictation UI', () => {
    it('LiveText runs the typed text, finals and italic partial together as one paragraph', async () => {
        const { getByTestId } = await render(
            <ThemeProvider>
                <LiveText text="Note for the team:" committed="The demo moved to Thursday." partial="who can bring the" />
            </ThemeProvider>,
        );
        const para = getByTestId('dictation-live');
        const partial = getByTestId('dictation-partial');
        expect(para.props.children.flat(Infinity).filter((c: unknown) => typeof c === 'string').join('')).toBe('Note for the team: The demo moved to Thursday. ');
        expect(StyleSheet.flatten(partial.props.style).fontStyle).toBe('italic');
        expect(partial.props.children).toBe('who can bring the');
    });

    it('the Stop button is a full 44 pt target labeled Stop dictation', async () => {
        const { getByTestId } = await render(
            <ThemeProvider>
                <DictateButton phase="listening" onPress={() => undefined} />
            </ThemeProvider>,
        );
        const button = getByTestId('composer-dictate');
        expect(button.props.accessibilityLabel).toBe('Stop dictation');
        const style = StyleSheet.flatten(button.props.style);
        expect(style.minWidth).toBeGreaterThanOrEqual(44);
        expect(style.minHeight ?? style.height).toBeGreaterThanOrEqual(44);
    });
});
