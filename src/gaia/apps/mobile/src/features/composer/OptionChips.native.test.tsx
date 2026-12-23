// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { UIProvider } from '@/ui';

import { hasOptionChips, OptionChips } from './OptionChips';
import type { ComposerOptions } from './composerOptions';

const opts = { includeHiddenElements: true };
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

async function mount(options: ComposerOptions) {
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <UIProvider>
                <OptionChips options={options} />
            </UIProvider>
        </SafeAreaProvider>,
    );
}

describeNative('The new chat memory chip', () => {
    it('opens Memory for this chat and picks Remember or Private', async () => {
        const onChange = jest.fn();
        await mount({ private: { on: false, onChange, memory: 'on' } });
        await fireEvent.press(screen.getByTestId('memory-chip', opts));
        expect(screen.getByText('Memory for this chat', opts)).toBeTruthy();
        await fireEvent.press(screen.getByTestId('memory-private', opts));
        expect(onChange).toHaveBeenLastCalledWith(true);
    });

    it('names the setting without a value while the PC has not said it', async () => {
        const onChange = jest.fn();
        await mount({ private: { on: false, onChange, memory: 'unknown' } });
        const chip = screen.getByTestId('memory-chip', opts);
        expect(chip).toHaveTextContent('Remember across chats');
        expect(chip.props.accessibilityLabel).toBe('Remember across chats');
        expect(screen.queryByText(/unknown/i, opts)).toBeNull();
        await fireEvent.press(chip);
        await fireEvent.press(screen.getByTestId('memory-private', opts));
        expect(onChange).toHaveBeenLastCalledWith(true);
    });

    it('is not shown with memory off, or while the chat is private', () => {
        expect(hasOptionChips({ private: { on: false, onChange: jest.fn(), disabled: true, memory: 'off' } })).toBe(false);
        expect(hasOptionChips({ private: { on: false, onChange: jest.fn(), memory: 'on' } })).toBe(true);
    });
});
