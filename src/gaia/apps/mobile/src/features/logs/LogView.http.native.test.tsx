// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { Platform, Share } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { createRecordingFetch, jsonResponse, type Responder } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';

import { LINES_PER_BLOCK, LogView } from './LogView';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const BASE = 'http://192.168.1.20:4200';
const READ = {
    available: true,
    source: 'file',
    log_path: 'example-server.log',
    cursor: '9',
    dropped: 0,
    lines: [
        { text: 'INFO fine line', severity: 'info' },
        { text: 'ERROR broken line', severity: 'error' },
    ],
};

async function mountView(follow = false, responder: Responder = () => jsonResponse(READ)) {
    const { fetch, calls } = createRecordingFetch(responder);
    const client = createHttpClient({ baseUrl: BASE, token: null, fetch });
    await render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <LogView source="gaia" file="example-server.log" active initialFollow={follow} />
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>,
    );
    return { calls };
}

describeNative('LogView controls over HTTP', () => {
    it('the warnings-only chip filters on the phone: no request, and no level parameter, ever goes out', async () => {
        const { calls } = await mountView();
        expect(await screen.findByText(/fine line/)).toBeTruthy();
        const chip = screen.getByTestId('log-problems-only');
        expect(chip).not.toBeChecked();
        await fireEvent.press(chip);
        expect(screen.getByTestId('log-problems-only')).toBeChecked();
        expect(screen.queryByText(/fine line/)).toBeNull();
        expect(screen.getByText(/broken line/)).toBeTruthy();
        expect(calls).toHaveLength(1);
        expect(calls[0]!.url).toBe(`${BASE}/api/logs/gaia?file=example-server.log&limit=500`);
        await fireEvent.press(screen.getByTestId('log-problems-only'));
        expect(screen.getByText(/fine line/)).toBeTruthy();
    });

    it('Copy and Share with no lines to send say there is nothing yet, and send nothing', async () => {
        const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
        (Clipboard.setStringAsync as jest.Mock).mockClear();
        await mountView(false, () => jsonResponse({ ...READ, lines: [{ text: 'INFO fine line', severity: 'info' }] }));
        await screen.findByText(/fine line/);
        await fireEvent.press(screen.getByTestId('log-problems-only'));
        await fireEvent.press(screen.getByTestId('log-copy'));
        expect(await screen.findByText('No log lines yet. Refresh, or turn on Follow.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('log-share'));
        expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
        expect(share).not.toHaveBeenCalled();
    });

    it('the follow chip is a checkbox that flips, and a refresh reads again from the top', async () => {
        const { calls } = await mountView(true);
        await screen.findByText(/fine line/);
        expect(screen.getByTestId('log-follow')).toBeChecked();
        await fireEvent.press(screen.getByTestId('log-follow'));
        expect(screen.getByTestId('log-follow')).not.toBeChecked();
        await fireEvent.press(screen.getByTestId('log-refresh'));
        await waitFor(() => expect(calls.length).toBeGreaterThan(1));
        expect(calls[calls.length - 1]!.url).toBe(`${BASE}/api/logs/gaia?file=example-server.log&limit=500`);
    });

    it('Refresh, Copy and Share are icon buttons with their action labels, and copy and share send the shown text', async () => {
        const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
        await mountView();
        await screen.findByText(/fine line/);
        expect(screen.getByLabelText('Refresh')).toBe(screen.getByTestId('log-refresh'));
        expect(screen.getByLabelText('Copy')).toBe(screen.getByTestId('log-copy'));
        expect(screen.getByLabelText('Share')).toBe(screen.getByTestId('log-share'));
        await fireEvent.press(screen.getByTestId('log-problems-only'));
        await fireEvent.press(screen.getByTestId('log-copy'));
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith('ERROR broken line');
        await fireEvent.press(screen.getByTestId('log-share'));
        expect(share).toHaveBeenCalledWith({ message: 'ERROR broken line' });
        share.mockRestore();
    });

    it('a screen reader gets the lines a block at a time: each block is a text element holding its lines', async () => {
        const lines = Array.from({ length: LINES_PER_BLOCK * 2 + 5 }, (_, i) => ({ text: `INFO line ${i}`, severity: i === 3 ? 'error' : 'info' }));
        await mountView(false, () => jsonResponse({ ...READ, lines }));
        await screen.findByText(new RegExp(`line ${lines.length - 1}$`));
        type Props = { accessible?: boolean; accessibilityLabel?: string; accessibilityElementsHidden?: boolean; importantForAccessibility?: string };
        type Node = { children: (Node | string)[]; props: Props; parent: Node | null };
        const textOf = (node: Node | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''));
        const blocks = screen.getAllByTestId('log-block') as unknown as Node[];
        const slices = [lines.slice(0, LINES_PER_BLOCK), lines.slice(LINES_PER_BLOCK, LINES_PER_BLOCK * 2), lines.slice(LINES_PER_BLOCK * 2)];
        expect(blocks.map(textOf)).toEqual(slices.map((slice) => slice.map((line) => line.text).join('\n')));
        for (const block of blocks) {
            // With no label of its own, a paragraph's text is what the screen reader reads.
            expect(block.props.accessible).not.toBe(false);
            expect(block.props.accessibilityLabel).toBeUndefined();
            // No container above folds the blocks into one element or hides them.
            for (let node = block.parent; node; node = node.parent) {
                expect(node.props.accessible).not.toBe(true);
                expect(node.props.accessibilityElementsHidden).not.toBe(true);
                expect(node.props.importantForAccessibility).not.toBe('no-hide-descendants');
            }
        }
    });

    it('the log text is caption-size mono', async () => {
        await mountView();
        const block = (await screen.findByText(/INFO fine line/)).parent!;
        const style = [block.props.style].flat(Infinity).filter(Boolean).reduce((a, s) => ({ ...a, ...s }), {});
        expect(style.fontSize).toBe(13);
        expect(String(style.fontFamily)).toMatch(/mono/i);
    });
});

describeNative('Show earlier lines', () => {
    const PAGED = { ...READ, start_cursor: '40', more_before: true };
    const EARLIER = {
        available: true,
        source: 'file',
        lines: [{ text: 'INFO older line', severity: 'info' }],
        start_cursor: '0',
        more_before: false,
    };

    it('shows while the PC has lines before the first one, and is gone at the start of the file', async () => {
        await mountView(false, () => jsonResponse(PAGED));
        expect(await screen.findByTestId('log-show-earlier')).toBeTruthy();
        expect(screen.getByText('Show earlier lines')).toBeTruthy();
    });

    it('is hidden when the first page starts at the top of the file', async () => {
        await mountView(false, () => jsonResponse({ ...READ, start_cursor: '0', more_before: false }));
        await screen.findByText(/fine line/);
        expect(screen.queryByTestId('log-show-earlier')).toBeNull();
    });

    it('puts the earlier lines in front, turns Follow off and asks before the first line', async () => {
        const { calls } = await mountView(true, (call) => jsonResponse(call.url.includes('before=') ? EARLIER : PAGED));
        await screen.findByText(/fine line/);
        expect(screen.getByTestId('log-follow')).toBeChecked();
        await fireEvent.press(screen.getByTestId('log-show-earlier'));
        expect(await screen.findByText(/older line/)).toBeTruthy();
        expect(calls.at(-1)!.url).toBe(`${BASE}/api/logs/gaia?file=example-server.log&before=40&limit=500`);
        expect(screen.getByTestId('log-follow')).not.toBeChecked();
        expect(screen.getByText(/fine line/)).toBeTruthy();
        expect(screen.queryByTestId('log-show-earlier')).toBeNull();
    });

    it('a failed read shows an error and keeps the lines already shown', async () => {
        await mountView(false, (call) => (call.url.includes('before=') ? jsonResponse({ detail: 'nope' }, 500) : jsonResponse(PAGED)));
        await screen.findByText(/fine line/);
        await fireEvent.press(screen.getByTestId('log-show-earlier'));
        expect(await screen.findByTestId('log-earlier-failed')).toBeTruthy();
        expect(screen.getByText(/fine line/)).toBeTruthy();
        expect(screen.getByTestId('log-show-earlier')).toBeTruthy();
    });
});
