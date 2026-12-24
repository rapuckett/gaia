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

describeNative('The composer option chips', () => {
    it('shows no memory chip: memory on or unknown leaves the row empty', () => {
        expect(hasOptionChips({ private: { on: false, onChange: jest.fn(), memory: 'on' } })).toBe(false);
        expect(hasOptionChips({ private: { on: false, onChange: jest.fn(), memory: 'unknown' } })).toBe(false);
        expect(hasOptionChips({ private: { on: false, onChange: jest.fn(), disabled: true, memory: 'off' } })).toBe(false);
    });

    it('shows a Private chip while the chat is private, and one tap ends it', async () => {
        const onChange = jest.fn();
        await mount({ private: { on: true, onChange, memory: 'on' } });
        expect(hasOptionChips({ private: { on: true, onChange, memory: 'on' } })).toBe(true);
        expect(screen.queryByTestId('memory-chip', opts)).toBeNull();
        await fireEvent.press(screen.getByTestId('private-chip', opts));
        expect(onChange).toHaveBeenLastCalledWith(false);
    });
});
