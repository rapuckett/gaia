// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { useConnectionStore } from '@/state/connection';
import { ThemeProvider } from '@/ui';

import { LOG_SCENES, logSceneClient } from './devScenes';
import { LogsScreen } from './LogsScreen';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

function wrapFor(scene: string, client = logSceneClient(LOG_SCENES[scene]!)) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return function Wrap({ children }: { children: ReactNode }) {
        return (
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ThemeProvider>
                <QueryClientProvider client={queryClient}>
                    <GaiaClientProvider client={client}>{children}</GaiaClientProvider>
                </QueryClientProvider>
            </ThemeProvider>
        </SafeAreaProvider>
        );
    };
}

describeNative('LogsScreen', () => {
    it('shows the PC lines, and only the warnings and errors once the filter is on', async () => {
        const scene = LOG_SCENES.errors!;
        await render(<LogsScreen onBack={() => {}} initialSource={scene.source} initialFollow={false} />, { wrapper: wrapFor('errors') });
        expect(await screen.findByText(/free memory is low/)).toBeTruthy();
        expect(screen.getByText(/turn started/)).toBeTruthy();
        expect(screen.queryByText('Read from')).toBeNull();
        await fireEvent.press(screen.getByTestId('log-problems-only'));
        expect(screen.queryByText(/turn started/)).toBeNull();
        expect(screen.getByText(/permission denied/)).toBeTruthy();
    });

    it('shows the privacy line once, above the chips and the Share button', async () => {
        await render(<LogsScreen onBack={() => {}} initialSource="gaia" initialFollow={false} />, { wrapper: wrapFor('errors') });
        const share = await screen.findByTestId('log-share');
        const privacy = screen.getByText(/Lines can quote your chats/);
        expect(screen.getAllByText(/Lines can quote your chats/)).toHaveLength(1);
        const order = (n: unknown): number[] => {
            const path: number[] = [];
            let cur = n as { parent: { children: unknown[] } | null } | null;
            while (cur?.parent) { path.unshift(cur.parent.children.indexOf(cur)); cur = cur.parent as never; }
            return path;
        };
        const [p, c, sh] = [order(privacy), order(screen.getByTestId('log-follow')), order(share)];
        const before = (a: number[], b: number[]) => { const i = a.findIndex((x, k) => x !== b[k]); return i >= 0 && a[i]! < b[i]!; };
        expect(before(p, c)).toBe(true);
        expect(before(p, sh)).toBe(true);
    });

    it('shows the PC\'s reason when the log is unavailable, and the failure, never an empty log, when the read fails', async () => {
        const down = await render(<LogsScreen onBack={() => {}} initialSource="model_server" initialFollow={false} />, { wrapper: wrapFor('unavailable') });
        expect(await screen.findByText(/Connection refused/)).toBeTruthy();
        expect(screen.queryByTestId('log-empty')).toBeNull();
        await down.unmount();

        await render(<LogsScreen onBack={() => {}} initialSource="gaia" initialFollow={false} />, { wrapper: wrapFor('failed') });
        expect(await screen.findByText(/No Lemonade Server is chosen yet/)).toBeTruthy();
        expect(screen.queryByTestId('log-empty')).toBeNull();
    });

    it('saves the report on the PC from a paired phone and shows the file name it answers with', async () => {
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc.local:4443', pcId: 'pc-1', pinned: true } });
        const scene = LOG_SCENES.errors!;
        const client = createFakeClient({ logSources: { sources: [{ id: scene.source, files: [] }] }, logReads: { [scene.source]: scene.read }, setupReport: { name: 'gaia-report-1.zip', size_bytes: 2048 } });
        const view = await render(<LogsScreen onBack={() => {}} />, { wrapper: wrapFor('errors', client) });
        await fireEvent.press(await view.findByTestId('logs-save-all'));
        expect(await view.findByTestId('logs-save-all-saved')).toBeTruthy();
        expect(screen.getByText(/gaia-report-1\.zip/)).toBeTruthy();
        expect(screen.queryByTestId('logs-save-all-refusal')).toBeNull();
        useConnectionStore.setState({ connection: null });
    });

    it('switches to the source a later link names, and ignores a link with none', async () => {
        const view = await render(<LogsScreen onBack={() => {}} initialSource="gaia" initialFollow={false} />, { wrapper: wrapFor('errors') });
        await screen.findByText(/free memory is low/);
        const selected = () => ['model_server', 'gaia', 'service'].filter((id) => screen.getByTestId(`log-tabs-${id}`).props.accessibilityState?.selected === true);
        expect(selected()).toEqual(['gaia']);
        await view.rerender(<LogsScreen onBack={() => {}} initialSource="service" initialFollow={false} />);
        expect(selected()).toEqual(['service']);
        await view.rerender(<LogsScreen onBack={() => {}} initialSource={undefined} initialFollow={false} />);
        expect(selected()).toEqual(['service']);
    });

    it('lets a screen reader read the lines: no label replaces them', async () => {
        await render(<LogsScreen onBack={() => {}} initialSource="gaia" initialFollow={false} />, { wrapper: wrapFor('errors') });
        const line = await screen.findByText(/free memory is low/);
        type Host = { props: { accessibilityLabel?: string }; parent: Host | null };
        let node: Host | null = line as unknown as Host;
        while (node) {
            expect(node.props.accessibilityLabel).toBeUndefined();
            node = node.parent;
        }
    });
});
