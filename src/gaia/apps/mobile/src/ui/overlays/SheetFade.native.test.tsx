// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Dimensions, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Button, Sheet, Text, ThemeProvider } from '@/ui';

import { enterFor, exitFor } from '../motion/spec';
import { SheetHost } from './SheetHost';
import { sheetStore } from './sheetStore';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const HIDDEN = { includeHiddenElements: true };
const onPress = jest.fn();

async function show(view: number, content: number) {
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <SheetHost>
                    <Sheet open onClose={() => undefined} title="Send?" footer={<Button label="Continue" onPress={onPress} testID="go" />}>
                        <Text>Long</Text>
                    </Sheet>
                </SheetHost>
            </ThemeProvider>
        </SafeAreaProvider>,
    );
    await resize(view, content);
}
const body = () => screen.getByTestId('sheet-scroll', HIDDEN);
const resize = async (view: number, content: number) => {
    await fireEvent(body(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: view } } });
    await fireEvent(body(), 'contentSizeChange', 390, content);
};
const at = (y: number) => ({ nativeEvent: { contentOffset: { x: 0, y } } });
const fades = () => ({ top: screen.queryByTestId('sheet-fade-start', HIDDEN) !== null, bottom: screen.queryByTestId('sheet-fade', HIDDEN) !== null });

describeNative("a sheet's body", () => {
    afterEach(async () => {
        await act(async () => sheetStore.reset());
        onPress.mockClear();
    });

    it('fades at the bottom while there is more below, and only at the top once scrolled to the end', async () => {
        await show(300, 700);
        expect(fades()).toEqual({ top: false, bottom: true });
        await fireEvent.scroll(body(), at(100));
        expect(fades()).toEqual({ top: true, bottom: true });
        await fireEvent.scroll(body(), at(400));
        expect(fades()).toEqual({ top: true, bottom: false });
        await fireEvent.scroll(body(), at(0));
        expect(fades()).toEqual({ top: false, bottom: true });
    });

    it.each(['momentumScrollEnd', 'scrollEndDrag'])('knows the end from %s alone, when the last scroll event was dropped', async (event) => {
        await show(300, 700);
        await fireEvent(body(), event, at(400));
        expect(fades()).toEqual({ top: true, bottom: false });
    });

    it('shows none while everything fits, and follows a change of text size or rotation', async () => {
        await show(300, 300);
        expect(fades()).toEqual({ top: false, bottom: false });
        await resize(300, 900);
        expect(fades()).toEqual({ top: false, bottom: true });
        await resize(900, 900);
        expect(fades()).toEqual({ top: false, bottom: false });
    });

    it('grows with the text, up to a quarter of the body', async () => {
        const window = Dimensions.get('window');
        const device = Dimensions.get('screen');
        const box = () => StyleSheet.flatten(screen.getByTestId('sheet-fade', HIDDEN).props.style);
        const scale = (fontScale: number) => act(async () => Dimensions.set({ window: { ...window, fontScale }, screen: { ...device, fontScale } }));
        try {
            await scale(1);
            await show(300, 700);
            expect(box()).toMatchObject({ height: 24, maxHeight: '25%' });
            await scale(3);
            expect(box()).toMatchObject({ height: 72, maxHeight: '25%' });
        } finally {
            await act(async () => Dimensions.set({ window, screen: device }));
        }
    });

    it('lies over the body alone, takes no taps, is skipped by screen readers, and leaves the button enabled', async () => {
        await show(300, 700);
        expect(screen.queryByTestId('sheet-fade')).toBeNull();
        const fade = screen.getByTestId('sheet-fade', HIDDEN);
        expect(fade.props.pointerEvents).toBe('none');
        const box = body().parent!;
        expect(within(box).queryByTestId('sheet-fade', HIDDEN)).not.toBeNull();
        expect(within(box).queryByTestId('go', HIDDEN)).toBeNull();
        expect(StyleSheet.flatten(box.props.style)).toEqual({ flexShrink: 1 });
        await fireEvent.press(screen.getByTestId('go'));
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('eases in and out in 120 ms, also under Reduce Motion, and moves nothing', () => {
        for (const reduced of [false, true])
            for (const spec of [enterFor('quickFade', reduced), exitFor('quickFade', reduced)]) expect(spec).toMatchObject({ duration: 120, offset: 0, height: false });
    });
});
