// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useDemoStore } from '@/state/demo';
import { usePcReachStore } from '@/state/pcReach';
import { LOCK_REASON_MS, UIProvider } from '@/ui';

import { AttachButton, type AttachMenu } from './AttachButton';
import type { ComposerOptions } from './composerOptions';
import { pasteImage, pickCamera, pickDocuments, pickPhotos } from './pickFiles';

jest.mock('./pickFiles', () => ({
    CameraDeniedError: class extends Error {},
    clipboardHasImage: jest.fn(async () => true),
    pasteImage: jest.fn(async () => []),
    pickCamera: jest.fn(async () => []),
    pickDocuments: jest.fn(async () => []),
    pickPhotos: jest.fn(async () => []),
}));

const opts = { includeHiddenElements: true };
const ROWS = ['camera', 'photo', 'file', 'paste'] as const;
const PICKERS = { camera: pickCamera, photo: pickPhotos, file: pickDocuments, paste: pasteImage };
const HANDLERS: AttachMenu = { onPick: jest.fn(), onError: jest.fn() };
const DEMO = 'Attaching your own files needs your PC.';
const row = (id: string) => screen.getByTestId(`composer-menu-${id}`, opts);
const reasonOf = (id: string) => screen.queryByTestId(`composer-menu-${id}-reason`, opts);
let announced: jest.SpyInstance;

async function open(attach: AttachMenu, options?: ComposerOptions) {
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient()}>
                <GaiaClientProvider client={createFakeClient()}>
                    <UIProvider>
                        <AttachButton attach={attach} options={options} showPaste initialOpen />
                    </UIProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    await act(async () => undefined);
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    announced = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
});
afterEach(() => {
    jest.useRealTimers();
    useDemoStore.setState(useDemoStore.getInitialState());
    usePcReachStore.setState({ reach: 'answered' });
});

const STATES = [
    { state: 'in the demo', attach: HANDLERS, reason: DEMO, before: () => useDemoStore.setState({ phase: 'on' }) },
    { state: 'with no PC paired', attach: {}, reason: 'This needs your PC', before: () => undefined },
    { state: 'while the PC is away', attach: HANDLERS, reason: "Needs your PC, which can't be reached right now.", before: () => usePcReachStore.setState({ reach: 'unreachable' }) },
    { state: 'with a retired agent', attach: { ...HANDLERS, unavailable: 'Read-only chat' }, reason: 'Read-only chat', before: () => undefined },
    { state: 'with handlers gone and an empty reason', attach: { unavailable: '' }, reason: 'This needs your PC', before: () => undefined },
];

describe.each(STATES)('attaching $state', ({ attach, reason, before }) => {
    it('shows the reason only once a row is tapped, under that row alone, and opens nothing', async () => {
        before();
        await open(attach);
        expect(screen.queryByText(reason, opts)).toBeNull();
        for (const id of ROWS) {
            expect(row(id)).toBeDisabled();
            expect(row(id).props.accessibilityHint).toBe(reason);
            announced.mockClear();
            await fireEvent.press(row(id));
            expect(reasonOf(id)).toHaveTextContent(reason);
            expect(screen.getAllByText(reason, opts)).toHaveLength(1);
            expect(announced.mock.calls).toEqual([[reason]]);
            for (let n = reasonOf(id); n; n = n.parent) expect(n.props.accessibilityLiveRegion ?? 'none').toBe('none');
            expect(PICKERS[id]).not.toHaveBeenCalled();
        }
    });

    it('answers a second tap again, with its own full time', async () => {
        before();
        await open(attach);
        await fireEvent.press(row('photo'));
        await act(async () => jest.advanceTimersByTime(LOCK_REASON_MS - 1000));
        await fireEvent.press(row('photo'));
        expect(announced).toHaveBeenCalledTimes(2);
        await act(async () => jest.advanceTimersByTime(LOCK_REASON_MS - 1000));
        expect(reasonOf('photo')).toHaveTextContent(reason);
        await act(async () => jest.advanceTimersByTime(1000));
        expect(reasonOf('photo')).toBeNull();
        await fireEvent.press(row('photo'));
        expect(reasonOf('photo')).toHaveTextContent(reason);
    });
});

it.each(ROWS)('a switched-on %s row still opens its picker, with no reason', async (id) => {
    await open(HANDLERS);
    expect(row(id)).toBeEnabled();
    await fireEvent.press(row(id));
    expect(PICKERS[id]).toHaveBeenCalledTimes(1);
    expect(announced).not.toHaveBeenCalled();
});

it.each([
    ['research', { research: { on: false, onChange: jest.fn(), unavailable: 'Read-only chat' } }, 'Not available for this chat: Read-only chat'],
    ['private', { private: { on: false, onChange: jest.fn(), disabled: true, note: 'Memory is off' } }, 'Memory is off'],
] as [string, ComposerOptions, string][])('a tap on a switched-off %s says why and changes nothing', async (id, options, reason) => {
    await open(HANDLERS, options);
    expect(screen.queryByText(reason, opts)).toBeNull();
    await fireEvent.press(row(id));
    expect(reasonOf(id)).toHaveTextContent(reason);
    expect(announced).toHaveBeenCalledWith(reason);
    expect((options.research ?? options.private)!.onChange).not.toHaveBeenCalled();
    await fireEvent.press(row(id));
    expect(announced).toHaveBeenCalledTimes(2);
});
