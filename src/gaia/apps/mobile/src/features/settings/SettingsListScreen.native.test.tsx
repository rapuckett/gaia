// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform, TextInput } from 'react-native';

import { fakeHardwareKeyboard } from '@/test-support/fakeHardwareKeyboard';
import { useLocaleStore } from '@/state/locale';
import { ThemeProvider } from '@/ui';
import { TITLE_MAX_FONT_SCALE } from '@/ui/theme/a11y';

import { SECTION_ORDER, type SectionId } from './sections';
import { SettingsListScreen } from './SettingsListScreen';

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
}));

const mockPush = jest.fn();
let mockFocused = true;
jest.mock('expo-router', () => ({
    useRouter: () => ({ replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
    useIsFocused: () => mockFocused,
    router: { push: (...args: unknown[]) => mockPush(...args) },
}));

const row = (id: string) => screen.getByTestId(`settings-section-${id}`);
const first = SECTION_ORDER[0];
const second = SECTION_ORDER[1];
const last = SECTION_ORDER[SECTION_ORDER.length - 1];

/** The section whose row carries the focus ring, or null when none does. */
function ringed(): string | null {
    const rings = screen.queryAllByTestId('list-row-focus-ring');
    if (rings.length === 0) return null;
    expect(rings).toHaveLength(1);
    const id = SECTION_ORDER.find((s) => within(rings[0].parent!).queryByTestId(`settings-section-${s}`));
    return id ?? 'unknown';
}

const opened = () => mockPush.mock.calls.map(([href]) => (href as { params: { section: string } }).params.section);

async function show(initialSection: SectionId = first) {
    await render(
        <ThemeProvider>
            <SettingsListScreen initialSection={initialSection} />
        </ThemeProvider>,
    );
}

(Platform.OS === 'web' ? describe.skip : describe)('the section list at the largest text', () => {
    it('stops its one-word names before they break inside the word', async () => {
        await show();
        expect(screen.getByText('Permissions').props.maxFontSizeMultiplier).toBe(TITLE_MAX_FONT_SCALE);
        await fireEvent.changeText(screen.getByTestId('settings-search'), 'permissions');
        expect(screen.getAllByText('Permissions')[0]!.props.maxFontSizeMultiplier).toBe(TITLE_MAX_FONT_SCALE);
    });

    it('draws a long German name with places to break, and says and finds the plain one', async () => {
        await act(() => useLocaleStore.getState().setLocale('de'));
        await show();
        expect(row('notifications')).toHaveTextContent('Be\u00ADnach\u00ADrich\u00ADti\u00ADgun\u00ADgen');
        for (const [id, name] of [['notifications', 'Benachrichtigungen'], ['permissions', 'Berechtigungen']] as const) {
            expect(row(id).props.accessibilityLabel).toBe(name);
            await fireEvent.changeText(screen.getByTestId('settings-search'), name);
            expect(screen.getByTestId(`settings-hit-settings.section.${id}`).props.accessibilityLabel).toBe(name);
            await fireEvent.changeText(screen.getByTestId('settings-search'), '');
        }
        await act(() => useLocaleStore.getState().setLocale(null));
    });

    it('reads every German search result plain, and a setting with the page it is on', async () => {
        await act(() => useLocaleStore.getState().setLocale('de'));
        await show();
        for (const query of ['Benachrichtigungen', 'Sprache']) {
            await fireEvent.changeText(screen.getByTestId('settings-search'), query);
            const hits = await screen.findAllByTestId(/^settings-hit-/);
            expect(hits.length).toBeGreaterThan(0);
            for (const hit of hits) expect(String(hit.props.accessibilityLabel)).not.toContain('\u00AD');
        }
        const language = screen.getByTestId('settings-hit-settings.language');
        expect(String(language.props.accessibilityLabel)).toContain(', ');
        await act(() => useLocaleStore.getState().setLocale(null));
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('SET-NAV-06 the section list with a hardware keyboard', () => {
    let keyboard: ReturnType<typeof fakeHardwareKeyboard>;
    beforeEach(() => {
        mockFocused = true;
        mockPush.mockClear();
    });
    afterEach(() => act(() => keyboard.restore()));

    it('SET-NAV-06: touch only, no row is current or ringed and no key is captured', async () => {
        keyboard = fakeHardwareKeyboard();
        await show();
        SECTION_ORDER.forEach((id) => expect(row(id)).not.toBeSelected());
        expect(ringed()).toBeNull();
        expect(keyboard.capturing).toBe(false);
    });

    it('SET-NAV-06: a connected keyboard alone (the simulator always has the Mac\'s) shows nothing until a key is pressed', async () => {
        keyboard = fakeHardwareKeyboard();
        await show();
        await act(() => keyboard.attach());
        expect(row(first)).not.toBeSelected();
        expect(keyboard.capturing).toBe(false);
        await act(() => keyboard.type());
        expect(row(first)).toBeSelected();
        expect(keyboard.capturing).toBe(true);
    });

    it('SET-NAV-06: the on-screen keyboard showing turns the fill off until the next key press', async () => {
        keyboard = fakeHardwareKeyboard({ inUse: true });
        await show();
        await act(() => keyboard.showSoftKeyboard());
        expect(row(first)).not.toBeSelected();
        expect(keyboard.capturing).toBe(false);
        await act(() => keyboard.type());
        expect(row(first)).not.toBeSelected();
        await act(() => keyboard.hideSoftKeyboard());
        await act(() => keyboard.type());
        expect(row(first)).toBeSelected();
    });

    it('SET-NAV-06: with a keyboard the current section is filled, and the outline waits for a key', async () => {
        keyboard = fakeHardwareKeyboard({ inUse: true });
        await show(second);
        expect(row(second)).toBeSelected();
        expect(ringed()).toBeNull();
    });

    it('SET-NAV-06: Down, Up, Home and End move the outline, wrapping at the ends, and leave the current section alone', async () => {
        keyboard = fakeHardwareKeyboard({ inUse: true });
        await show();
        await act(() => keyboard.press('down'));
        expect(ringed()).toBe(second);
        expect(row(first)).toBeSelected();
        expect(row(second)).not.toBeSelected();
        await act(() => keyboard.press('up'));
        await act(() => keyboard.press('up'));
        expect(ringed()).toBe(last);
        await act(() => keyboard.press('down'));
        expect(ringed()).toBe(first);
        await act(() => keyboard.press('end'));
        expect(ringed()).toBe(last);
        await act(() => keyboard.press('home'));
        expect(ringed()).toBe(first);
        expect(row(first)).toBeSelected();
        expect(mockPush).not.toHaveBeenCalled();
    });

    it('SET-NAV-06: Enter or Space opens the outlined section, which becomes current', async () => {
        keyboard = fakeHardwareKeyboard({ inUse: true });
        await show();
        await act(() => keyboard.press('end'));
        await act(() => keyboard.press('enter'));
        expect(row(last)).toBeSelected();
        await act(() => keyboard.press('home'));
        expect(row(last)).toBeSelected();
        await act(() => keyboard.press('space'));
        expect(opened()).toEqual([last, first]);
        expect(row(first)).toBeSelected();
        expect(row(last)).not.toBeSelected();
    });

    it('SET-NAV-06: a tap opens a section without the outline', async () => {
        keyboard = fakeHardwareKeyboard({ inUse: true });
        await show();
        await act(() => keyboard.press('down'));
        await fireEvent.press(row(last));
        expect(opened()).toEqual([last]);
        expect(row(last)).toBeSelected();
        expect(ringed()).toBeNull();
    });

    it('SET-NAV-06: without a keyboard, no outline shows even after a tap', async () => {
        keyboard = fakeHardwareKeyboard();
        await show();
        await fireEvent.press(row(last));
        expect(ringed()).toBeNull();
    });

    it('SET-NAV-06: the first key press turns the fill on; the keyboard going stops the capture', async () => {
        keyboard = fakeHardwareKeyboard();
        await show();
        let captured = true;
        await act(() => {
            captured = keyboard.press('down');
        });
        // The first press only shows a keyboard is in use; the list hears the next.
        expect(captured).toBe(false);
        expect(ringed()).toBeNull();
        expect(row(first)).toBeSelected();
        expect(keyboard.capturing).toBe(true);
        await act(() => keyboard.detach());
        expect(row(first)).not.toBeSelected();
        expect(keyboard.capturing).toBe(false);
    });

    it('SET-NAV-06: a hidden list captures nothing', async () => {
        mockFocused = false;
        keyboard = fakeHardwareKeyboard({ inUse: true });
        await show();
        expect(keyboard.capturing).toBe(false);
    });

    it('SET-NAV-06: a focused text field keeps its keys; nothing moves or opens', async () => {
        keyboard = fakeHardwareKeyboard({ inUse: true });
        await show();
        const field = jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({} as ReturnType<typeof TextInput.State.currentlyFocusedInput>);
        try {
            await act(() => keyboard.press('down'));
            await act(() => keyboard.press('enter'));
            await act(() => keyboard.press('space'));
        } finally {
            field.mockRestore();
        }
        expect(row(first)).toBeSelected();
        expect(ringed()).toBeNull();
        expect(mockPush).not.toHaveBeenCalled();
    });

    it('SET-NAV-06: the list comes back on the section that was current', async () => {
        keyboard = fakeHardwareKeyboard({ inUse: true });
        await show();
        await act(() => keyboard.press('end'));
        await screen.unmount();
        expect(keyboard.capturing).toBe(false);
        await render(
            <ThemeProvider>
                <SettingsListScreen />
            </ThemeProvider>,
        );
        expect(row(last)).toBeSelected();
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('SET-NAV-07 searching the section list', () => {
    beforeEach(() => {
        mockFocused = true;
        mockPush.mockClear();
    });

    it('an empty field shows the normal section list', async () => {
        await show();
        expect(screen.getByTestId('settings-search')).toBeTruthy();
        expect(row(first)).toBeTruthy();
        expect(screen.queryByTestId('settings-search-none')).toBeNull();
    });

    it('typing replaces the list with results; picking one opens its section on the anchor', async () => {
        await show();
        await fireEvent.changeText(screen.getByTestId('settings-search'), 'langauge');
        expect(screen.queryByTestId(`settings-section-${first}`)).toBeNull();
        await fireEvent.press(await screen.findByTestId('settings-hit-settings.language'));
        expect(mockPush).toHaveBeenCalledWith({ pathname: '/settings/[section]', params: { section: 'general', target: 'ui-language' } }, { withAnchor: true });
    });

    it('Return picks the first result, and a model setting carries its provider tab', async () => {
        await show();
        await fireEvent.changeText(screen.getByTestId('settings-search'), 'vram');
        await fireEvent(screen.getByTestId('settings-search'), 'submitEditing');
        expect(mockPush).toHaveBeenCalledWith({ pathname: '/settings/[section]', params: { section: 'model', target: 'gpu-memory', provider: 'local' } }, { withAnchor: true });
    });

    it('a query that matches nothing says so', async () => {
        await show();
        await fireEvent.changeText(screen.getByTestId('settings-search'), 'zzzzqq');
        expect(await screen.findByTestId('settings-search-none')).toBeTruthy();
    });
});

(Platform.OS === 'web' ? describe.skip : describe)('a search that finds nothing', () => {
    it('pressing Return says no setting matches, with the word typed', async () => {
        await show();
        const field = screen.getByTestId('settings-search');
        fireEvent.changeText(field, 'zzzzqq');
        fireEvent(field, 'submitEditing');
        expect(await screen.findByText(/No settings match/)).toBeTruthy();
        expect(mockPush).not.toHaveBeenCalled();
    });
});
