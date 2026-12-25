// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { useEffect, useState, type ReactElement } from 'react';
import { Dimensions, Platform, Pressable, ScrollView, StyleSheet, Text as RNText, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Button, HeaderTagProvider, Sheet, ThemeProvider, useSheetScroll, type SheetScrollHandle } from '@/ui';

import { SheetHost } from './SheetHost';
import { sheetStore } from './sheetStore';

let mockKeyboard = 0;
jest.mock('react-native-keyboard-controller', () => ({
    KeyboardAvoidingView: ({ children }: { children: ReactElement }) => children,
    useKeyboardState: () => mockKeyboard,
}));
const mockPans: { onUpdate(e: { translationY: number }): void; onDeactivate(e: { velocityY: number }): void }[] = [];
jest.mock('react-native-gesture-handler', () => {
    const { View: V } = jest.requireActual('react-native');
    return {
        GestureDetector: ({ children }: { children: ReactElement }) => <V testID="drag-area">{children}</V>,
        usePanGesture: (config: (typeof mockPans)[number]) => (mockPans.push(config), {}),
    };
});

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const HIDDEN = { includeHiddenElements: true };
const window = Dimensions.get('window');
const device = Dimensions.get('screen');
const size = (width: number, height: number) => act(async () => Dimensions.set({ window: { ...window, width, height }, screen: { ...device, width, height } }));

const onClose = jest.fn();
const onPress = jest.fn();
let mounts = 0;
let handle: SheetScrollHandle | null = null;

function Body() {
    const [count, setCount] = useState(0);
    const scroll = useSheetScroll();
    useEffect(() => {
        mounts += 1;
    }, []);
    useEffect(() => {
        handle = scroll;
    }, [scroll]);
    return (
        <View>
            <Pressable testID="count" onPress={() => setCount((n) => n + 1)}>
                <RNText>{`count ${count}`}</RNText>
            </Pressable>
        </View>
    );
}

const tree = (scrollToEnd = false) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <ThemeProvider>
            <SheetHost>
                <Sheet open onClose={onClose} title="Send?" scrollToEnd={scrollToEnd} footer={<Button label="Continue" onPress={onPress} testID="go" />}>
                    <Body />
                </Sheet>
            </SheetHost>
        </ThemeProvider>
    </SafeAreaProvider>
);

const get = (id: string) => screen.getByTestId(id, HIDDEN);
const layout = (id: string, height: number) => fireEvent(get(id), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });
const body = () => get('sheet-scroll');
const inBody = (id: string) => within(body()).queryByTestId(id, HIDDEN) !== null;
/** What the scroller holds, of the title, the body and the footer. */
const held = () => ['sheet-title-box', 'sheet-content', 'sheet-footer'].filter(inBody);

/** At 568 high the sheet may be 511, so a body with under 170 of room scrolls with its title and footer. */
async function measured(title: number, footer: number, content: number) {
    await layout('sheet-title-box', title);
    await layout('sheet-footer', footer);
    await layout('sheet-content', content);
}
async function show(title: number, footer: number, content: number, scrollToEnd = false) {
    const view = await render(tree(scrollToEnd));
    await measured(title, footer, content);
    return view;
}

describeNative('a sheet with little room for its body', () => {
    beforeEach(async () => {
        await size(320, 568);
        mockKeyboard = 0;
        mockPans.length = 0;
        mounts = 0;
        handle = null;
    });
    afterEach(async () => {
        await act(async () => sheetStore.reset());
        await size(window.width, window.height);
        jest.clearAllMocks();
        jest.restoreAllMocks();
    });

    it('scrolls the title, the body and the buttons together, in that order', async () => {
        await show(200, 190, 600);
        expect(held()).toEqual(['sheet-title-box', 'sheet-content', 'sheet-footer']);
        const drawn = JSON.stringify(screen.toJSON());
        expect(drawn.indexOf('sheet-title-box')).toBeLessThan(drawn.indexOf('sheet-content'));
        expect(drawn.indexOf('sheet-content')).toBeLessThan(drawn.indexOf('sheet-footer'));
        expect(within(body()).getByRole('header', { name: 'Send?' })).toBeTruthy();
    });

    it('takes the app’s header tag along with the title', async () => {
        await render(<HeaderTagProvider tag={<RNText testID="tag">Demo</RNText>}>{tree()}</HeaderTagProvider>);
        await measured(200, 190, 600);
        expect(within(get('sheet-title-box')).getByTestId('tag', HIDDEN)).toBeTruthy();
        expect(inBody('tag')).toBe(true);
    });

    it('keeps the title and buttons pinned with a third of the height left', async () => {
        await show(100, 100, 600);
        expect(held()).toEqual(['sheet-content']);
        expect(get('sheet-title-box')).toBeTruthy();
        expect(get('sheet-footer')).toBeTruthy();
    });

    it('keeps them pinned when the body fits whole, however little room there is', async () => {
        await show(200, 190, 40);
        expect(held()).toEqual(['sheet-content']);
    });

    it('decides without the keyboard, which moves no buttons', async () => {
        const view = await show(100, 120, 600);
        mockKeyboard = 260;
        await view.rerender(tree());
        expect(held()).toEqual(['sheet-content']);
    });

    it('switches with the screen size without remounting what is inside', async () => {
        await show(200, 190, 600);
        await fireEvent.press(get('count'));
        await size(320, 1400);
        expect(held()).toEqual(['sheet-content']);
        await size(320, 568);
        expect(held()).toHaveLength(3);
        expect(screen.getByText('count 1', HIDDEN)).toBeTruthy();
        expect(mounts).toBe(1);
    });

    it.each([
        ['pinned', 100],
        ['scrolling', 200],
    ])('closes by the handle, the scrim and the escape gesture when %s', async (_mode, title) => {
        await show(title, 190, 600);
        const area = within(get('drag-area'));
        expect(area.getByTestId('sheet-handle', HIDDEN)).toBeTruthy();
        expect(inBody('sheet-handle')).toBe(false);
        await act(async () => {
            mockPans.at(-1)!.onUpdate({ translationY: 200 });
            mockPans.at(-1)!.onDeactivate({ velocityY: 0 });
        });
        expect(onClose).toHaveBeenCalledTimes(1);
        await fireEvent.press(get('sheet-scrim'));
        await act(async () => get('sheet-host-overlay').props.onAccessibilityEscape());
        expect(onClose).toHaveBeenCalledTimes(3);
    });

    it('fades at the bottom until the buttons are reached, which can then be pressed', async () => {
        await show(200, 190, 600);
        await layout('sheet-scroll', 495);
        await fireEvent(body(), 'contentSizeChange', 320, 1006);
        expect(screen.queryByTestId('sheet-fade', HIDDEN)).not.toBeNull();
        await fireEvent.scroll(body(), { nativeEvent: { contentOffset: { x: 0, y: 511 } } });
        expect(screen.queryByTestId('sheet-fade', HIDDEN)).toBeNull();
        expect(screen.queryByTestId('sheet-fade-start', HIDDEN)).not.toBeNull();
        expect(inBody('go')).toBe(true);
        await fireEvent.press(get('go'));
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('brings a measured child to the top, past the title above it', async () => {
        const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo').mockImplementation(() => undefined);
        await show(200, 190, 600);
        handle!.scrollTo({ measureLayout: (_to: unknown, ok: (x: number, y: number) => void) => ok(0, 90) } as never);
        expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ y: 290 }));
    });

    it('scrollToEnd stops at the end of the body, above the buttons', async () => {
        const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo').mockImplementation(() => undefined);
        await show(200, 190, 600, true);
        await layout('sheet-scroll', 495);
        await fireEvent(body(), 'contentSizeChange', 320, 1006);
        expect(scrollTo).toHaveBeenLastCalledWith({ y: 321, animated: true });
    });

    it('keeps the wide layout’s title and close button pinned, and scrolls the buttons', async () => {
        await size(700, 320);
        await show(120, 190, 600);
        expect(held()).toEqual(['sheet-content', 'sheet-footer']);
        await fireEvent.press(within(get('sheet-title-box')).getByRole('button', { name: 'Close', ...HIDDEN }));
        expect(onClose).toHaveBeenCalled();
        expect(StyleSheet.flatten(get('sheet-scroll').parent!.props.style)).toEqual({ flexShrink: 1 });
    });
});
