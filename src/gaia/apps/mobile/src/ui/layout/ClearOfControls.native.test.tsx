// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Dimensions, Platform, StyleSheet, type AppStateStatus } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { followWindowControls, setCoveredFrames, type CoveredFrame, type WindowControlsNative, type WindowReport } from '@/platform/windowControls';
import { useLocaleStore } from '@/state/locale';
import { HeaderRow, HeaderTagProvider, Screen, Stack, Text, ThemeProvider, WindowPane } from '@/ui';

import { roomBeside } from './ClearOfControls';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

// An iPad mini on iPadOS 27.2 reported these for an iPhone app's window, 378 points wide.
const STATUS_BAR: CoveredFrame = { x: 0, y: 0, width: 756, height: 32 };
const DOTS: CoveredFrame = { x: 21, y: 43, width: 41, height: 22 };
const PAST_THE_DOTS = 62 + 8;

const header = (
    <Stack paddingX="lg" paddingY="sm">
        <HeaderRow>
            <Text>Chat</Text>
        </HeaderRow>
    </Stack>
);

function ui({ top = 32, content = <Screen banner={null} header={header} /> } = {}) {
    return (
        <SafeAreaProvider testID="page" initialMetrics={{ frame: { x: 0, y: 0, width: 378, height: 1158 }, insets: { top, left: 0, right: 0, bottom: 20 } }}>
            <ThemeProvider>{content}</ThemeProvider>
        </SafeAreaProvider>
    );
}

/** The padding the row's box adds inside the bar's own 16. */
function added(text = 'Chat'): { start: number; end: number } {
    let start = 0;
    let end = 0;
    for (let node = screen.getByText(text).parent; node; node = node.parent) {
        const style = StyleSheet.flatten(node.props.style) ?? {};
        start += Number(style.paddingStart ?? 0);
        end += Number(style.paddingEnd ?? 0);
    }
    return { start, end };
}

const covered = (...frames: CoveredFrame[]) => act(async () => setCoveredFrames(frames));

beforeEach(() => {
    if (Platform.OS !== 'web') Dimensions.set({ window: { width: 378, height: 1158, scale: 2, fontScale: 1 } });
    setCoveredFrames([]);
});
afterEach(() => {
    setCoveredFrames([]);
    useLocaleStore.setState({ locale: null });
});

describeNative('a header beside the window controls', () => {
    it('starts past them once they are reported, and goes back when they leave', async () => {
        await render(ui());
        expect(added()).toEqual({ start: 0, end: 0 });
        await covered(STATUS_BAR, DOTS);
        expect(16 + added().start).toBe(PAST_THE_DOTS);
        expect(added().end).toBe(0);
        await covered(STATUS_BAR);
        expect(added()).toEqual({ start: 0, end: 0 });
    });

    it('keeps the room on the same side of the screen in Arabic', async () => {
        useLocaleStore.setState({ locale: 'ar' });
        await render(ui());
        await covered(STATUS_BAR, DOTS);
        expect(added()).toEqual({ start: 0, end: PAST_THE_DOTS - 16 });
    });

    it('leaves the room on the right when they are there', async () => {
        await render(ui());
        await covered({ ...DOTS, x: 378 - 62 });
        expect(added()).toEqual({ start: 0, end: PAST_THE_DOTS - 16 });
    });

    it('ignores a status bar, a camera cutout above the header and anything lower on the page', async () => {
        await render(ui({ top: 59 }));
        await covered(STATUS_BAR, { x: 126, y: 14, width: 126, height: 37 }, { x: 0, y: 500, width: 40, height: 40 });
        expect(added()).toEqual({ start: 0, end: 0 });
    });

    it('moves the Demo tag of a page with no header', async () => {
        await render(ui({ content: <HeaderTagProvider tag={<Text>Demo</Text>}><Screen banner={null} /></HeaderTagProvider> }));
        await covered(DOTS);
        expect(16 + added('Demo').start).toBe(PAST_THE_DOTS);
    });

    it('needs no room beside the sidebar, which has them over it', async () => {
        await render(ui({ content: <WindowPane left={320}><Screen banner={null} header={header} /></WindowPane> }));
        await covered(DOTS);
        expect(added()).toEqual({ start: 0, end: 0 });
    });
});

describe('roomBeside', () => {
    const bar = { top: 40, height: 48, sides: { left: 16, right: 16 } };

    it('never leaves room for something across the middle or the whole width', () => {
        expect(roomBeside([STATUS_BAR, { x: 126, y: 14, width: 126, height: 37 }], { ...bar, top: 8 }, 378)).toEqual({ left: 0, right: 0 });
    });

    it('leaves no room when the bar already starts past them', () => {
        expect(roomBeside([DOTS], { ...bar, sides: { left: 72, right: 16 } }, 378)).toEqual({ left: 0, right: 0 });
    });
});

describe('followWindowControls', () => {
    const NOTHING: WindowReport = { frames: null, corners: null, expected: false };
    const UNSETTLED: WindowReport = { ...NOTHING, corners: { top: 0, left: 0, right: 0, below: 0 } };

    function fake(first: Partial<WindowReport>) {
        const state = { now: { ...NOTHING, ...first }, send: (_event: WindowReport): void => undefined, hear: (_event: unknown): void => undefined, remove: jest.fn() };
        const source: WindowControlsNative = {
            report: () => state.now,
            addListener: (_event, listener) => {
                state.send = (event) => {
                    state.now = event;
                    listener(event);
                };
                state.hear = listener as (event: unknown) => void;
                return { remove: state.remove };
            },
        };
        return { state, source };
    }

    afterEach(() => {
        followWindowControls(null);
        jest.restoreAllMocks();
    });

    it('takes what was already reported, then each change', async () => {
        const { state, source } = fake({ frames: [DOTS] });
        followWindowControls(source);
        if (Platform.OS !== 'web') {
            await render(ui());
            expect(16 + added().start).toBe(PAST_THE_DOTS);
            await act(async () => state.send({ ...NOTHING, frames: [] }));
            expect(added()).toEqual({ start: 0, end: 0 });
            await act(async () => state.send({ ...NOTHING, corners: { top: 32, left: 0, right: 0, below: 32 } }));
            expect(16 + added().start).toBe(PAST_THE_DOTS);
        }
        followWindowControls(null);
        expect(state.remove).toHaveBeenCalledTimes(1);
    });

    if (Platform.OS === 'web') return;

    it('starts past the usual place on an iPad from the first frame, and stays there once it is measured', async () => {
        const { state, source } = fake({ expected: true });
        followWindowControls(source);
        await render(ui());
        expect(16 + added().start).toBe(PAST_THE_DOTS);
        await act(async () => state.send({ ...NOTHING, corners: { top: 32, left: 66, right: 9.5, below: 75 } }));
        expect(16 + added().start).toBe(PAST_THE_DOTS);
    });

    it.each([
        ['covered frames', { frames: [DOTS] }],
        ['corner insets', { corners: { top: 32, left: 66, right: 9.5, below: 75 } }],
        ['the usual place', { expected: true }],
    ])("keeps the room from %s when a hardware keyboard's own onChange arrives", async (_name, first) => {
        const { state, source } = fake(first);
        followWindowControls(source);
        await render(ui());
        const room = added();
        expect(16 + room.start).toBe(PAST_THE_DOTS);
        await act(async () => state.hear({ attached: false }));
        expect(added()).toEqual(room);
        await act(async () => state.hear({ attached: true }));
        expect(added()).toEqual(room);
    });

    it('gives an iPhone and a Mac no room before any report', async () => {
        followWindowControls(fake({}).source);
        await render(ui());
        expect(added()).toEqual({ start: 0, end: 0 });
    });

    it('starts past them when the only report came before the safe area settled', async () => {
        followWindowControls(fake(UNSETTLED).source);
        await render(ui());
        expect(16 + added().start).toBe(PAST_THE_DOTS);
    });

    it.each([0, 100, 744])("goes by the page's own width when React Native says the window is %d wide", async (wrong) => {
        Dimensions.set({ window: { width: wrong, height: 1158, scale: 2, fontScale: 1 } });
        const right: CoveredFrame = { x: 316, y: 43, width: 41, height: 22 };
        await render(ui());
        await covered(DOTS, right);
        expect(added()).toEqual({ start: PAST_THE_DOTS - 16, end: PAST_THE_DOTS - 16 });
    });

    it('asks again as a header appears, so an event that never came leaves nothing covered', async () => {
        const { state, source } = fake({});
        followWindowControls(source);
        state.now = { ...NOTHING, expected: true };
        await render(ui());
        expect(16 + added().start).toBe(PAST_THE_DOTS);
    });

    it('asks again when the window changes, so an event that never came leaves nothing covered', async () => {
        const { state, source } = fake({});
        followWindowControls(source);
        await render(ui());
        expect(added()).toEqual({ start: 0, end: 0 });
        state.now = { ...NOTHING, expected: true };
        const resized = { frame: { x: 0, y: 0, width: 372, height: 700 }, insets: { top: 32, left: 0, right: 0, bottom: 20 } };
        await fireEvent(screen.getByTestId('page'), 'insetsChange', { nativeEvent: resized });
        expect(16 + added().start).toBe(PAST_THE_DOTS);
    });

    it('asks again when the app comes back to the front', async () => {
        const listen = jest.spyOn(AppState, 'addEventListener');
        const { state, source } = fake({});
        followWindowControls(source);
        await render(ui());
        expect(added()).toEqual({ start: 0, end: 0 });
        state.now = { ...NOTHING, frames: [DOTS] };
        const change = listen.mock.calls.find(([event]) => event === 'change')![1] as (next: AppStateStatus) => void;
        await act(async () => change('background'));
        expect(added()).toEqual({ start: 0, end: 0 });
        await act(async () => change('active'));
        expect(16 + added().start).toBe(PAST_THE_DOTS);
    });
});
