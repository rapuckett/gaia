// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, render, screen } from '@testing-library/react-native';
import { Platform, TextInput } from 'react-native';

import { fakeHardwareKeyboard } from '@/test-support/fakeHardwareKeyboard';
import { ThemeProvider } from '@/ui';

import { SECTION_ORDER } from './sections';
import { SettingsListScreen } from './SettingsListScreen';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));

const mockPush = jest.fn();
let mockFocused = true;
jest.mock('expo-router', () => ({
    useRouter: () => ({ replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
    useIsFocused: () => mockFocused,
    router: { push: (href: unknown) => mockPush(href) },
}));

const row = (id: string) => screen.getByTestId(`settings-section-${id}`);
const first = SECTION_ORDER[0];
const second = SECTION_ORDER[1];
const last = SECTION_ORDER[SECTION_ORDER.length - 1];

async function show() {
    await render(
        <ThemeProvider>
            <SettingsListScreen />
        </ThemeProvider>,
    );
}

(Platform.OS === 'web' ? describe.skip : describe)('SET-NAV-06 the section list with a hardware keyboard', () => {
    let keyboard: ReturnType<typeof fakeHardwareKeyboard>;
    beforeEach(() => {
        mockFocused = true;
        mockPush.mockClear();
    });
    afterEach(() => act(() => keyboard.restore()));

    it('SET-NAV-06: touch only, nothing is selected and no key is captured', async () => {
        keyboard = fakeHardwareKeyboard();
        await show();
        SECTION_ORDER.forEach((id) => expect(row(id)).not.toBeSelected());
        expect(keyboard.capturing).toBe(false);
        expect(keyboard.press('down')).toBe(false);
    });

    it('SET-NAV-06: Down, Up, Home and End move the selection and wrap at the ends, as on the PC', async () => {
        keyboard = fakeHardwareKeyboard({ attached: true });
        await show();
        expect(row(first)).toBeSelected();
        await act(() => keyboard.press('down'));
        expect(row(second)).toBeSelected();
        expect(row(first)).not.toBeSelected();
        await act(() => keyboard.press('up'));
        await act(() => keyboard.press('up'));
        expect(row(last)).toBeSelected();
        await act(() => keyboard.press('down'));
        expect(row(first)).toBeSelected();
        await act(() => keyboard.press('end'));
        expect(row(last)).toBeSelected();
        await act(() => keyboard.press('home'));
        expect(row(first)).toBeSelected();
        expect(mockPush).not.toHaveBeenCalled();
    });

    it('SET-NAV-06: a keyboard attached later turns the selection on; detaching it stops the capture', async () => {
        keyboard = fakeHardwareKeyboard();
        await show();
        await act(() => keyboard.attach());
        expect(row(first)).toBeSelected();
        expect(keyboard.capturing).toBe(true);
        await act(() => keyboard.detach());
        expect(row(first)).not.toBeSelected();
        expect(keyboard.capturing).toBe(false);
    });

    it('SET-NAV-06: a hidden list captures nothing', async () => {
        mockFocused = false;
        keyboard = fakeHardwareKeyboard({ attached: true });
        await show();
        expect(keyboard.capturing).toBe(false);
    });

    it('SET-NAV-06: a focused text field keeps its keys; the selection does not move', async () => {
        keyboard = fakeHardwareKeyboard({ attached: true });
        await show();
        const field = jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({} as ReturnType<typeof TextInput.State.currentlyFocusedInput>);
        try {
            await act(() => keyboard.press('down'));
            await act(() => keyboard.press('enter'));
        } finally {
            field.mockRestore();
        }
        expect(row(first)).toBeSelected();
        expect(mockPush).not.toHaveBeenCalled();
    });

    it('SET-NAV-06: Enter opens the selected section, and the list comes back with it selected', async () => {
        keyboard = fakeHardwareKeyboard({ attached: true });
        await show();
        await act(() => keyboard.press('end'));
        await act(() => keyboard.press('enter'));
        expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ section: last }) }));
        await screen.unmount();
        expect(keyboard.capturing).toBe(false);
        await show();
        expect(row(last)).toBeSelected();
    });
});
