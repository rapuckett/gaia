// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement, ReactNode } from 'react';
import { ActivityIndicator, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LIST_LOAD_TIMEOUT_MS } from '@/api/constants';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import type { GaiaClient } from '@/api/client.types';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

const en = translator('en');

/** A client whose every read either never answers (`hang`) or fails (`error`). */
function degraded(base: GaiaClient, mode: 'hang' | 'error'): GaiaClient {
    return new Proxy(base, {
        get(target, key, receiver) {
            const value = Reflect.get(target, key, receiver);
            if (typeof value !== 'function') return value;
            return () => (mode === 'hang' ? new Promise(() => undefined) : Promise.reject(new GaiaApiError(500, 'the PC failed')));
        },
    });
}

function setup(client: GaiaClient | null, extra?: (children: ReactNode) => ReactNode) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const frame = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={frame}>
                    <ThemeProvider>
                        <SheetHost>{extra ? extra(children) : children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    return { queryClient, wrapper };
}

/** Skeletons and spinners still on screen: a progress role (ListSkeleton, Spinner with a label), a test id naming one, or a bare ActivityIndicator. */
export function placeholdersOnScreen(): number {
    return (
        screen.queryAllByRole('progressbar', { includeHiddenElements: true }).length +
        screen.queryAllByTestId(/skeleton|spinner|loading/i, { includeHiddenElements: true }).length +
        screen.UNSAFE_queryAllByType(ActivityIndicator).length
    );
}

export function expectNoPlaceholder(): void {
    expect(placeholdersOnScreen()).toBe(0);
}

export interface LoadStatesCase {
    name: string;
    /** The screen, as the app mounts it. */
    screen: () => ReactElement;
    /** Fake client data that makes every list the screen reads empty. */
    emptyData?: FakeClientData;
    /** What the empty screen says; the helper fails when it is missing. */
    emptyText: RegExp | string;
    /** Extra providers the screen needs. */
    wrap?: (children: ReactNode) => ReactNode;
    /** Skip the no-PC outcome for a screen only ever mounted behind NeedsPcRoute. */
    behindNeedsPcRoute?: boolean;
}

/**
 * Renders a list screen in every way its first read can end (empty, failed, no PC, never answered) and fails
 * if a skeleton or spinner is still showing once it settles, or if no message is. A hung read is settled by
 * advancing fake timers past `LIST_LOAD_TIMEOUT_MS`.
 */
export function describeLoadStates(c: LoadStatesCase): void {
    // The web project can't mount the native tree these screens render.
    const suite = Platform.OS === 'web' ? describe.skip : describe;
    suite(`${c.name}: no endless placeholder`, () => {
        afterEach(() => {
            jest.useRealTimers();
        });

        it('shows its empty screen, not a skeleton, when the PC has nothing', async () => {
            const { queryClient, wrapper } = setup(createFakeClient(c.emptyData ?? {}), c.wrap);
            await render(c.screen(), { wrapper });
            expect(await screen.findByText(c.emptyText)).toBeTruthy();
            await waitFor(expectNoPlaceholder);
            queryClient.clear();
        });

        it('shows what failed and a Try again that responds when every read fails', async () => {
            const { queryClient, wrapper } = setup(degraded(createFakeClient(c.emptyData ?? {}), 'error'), c.wrap);
            await render(c.screen(), { wrapper });
            const retry = await screen.findByText(en('msg.tryAgain'));
            await waitFor(expectNoPlaceholder);
            fireEvent.press(retry);
            expect(await screen.findByText(en('msg.tryAgain'))).toBeTruthy();
            await waitFor(expectNoPlaceholder);
            queryClient.clear();
        });

        if (!c.behindNeedsPcRoute) {
            it('shows the needs-your-PC screen, not a skeleton, with no PC', async () => {
                const { queryClient, wrapper } = setup(null, c.wrap);
                await render(c.screen(), { wrapper });
                expect(await screen.findByText(en('mobileApp.noPc.needs'))).toBeTruthy();
                expectNoPlaceholder();
                queryClient.clear();
            });
        }

        it('turns a read that never answers into a failure with Try again', async () => {
            jest.useFakeTimers();
            const { queryClient, wrapper } = setup(degraded(createFakeClient(c.emptyData ?? {}), 'hang'), c.wrap);
            await render(c.screen(), { wrapper });
            await act(async () => {
                jest.advanceTimersByTime(LIST_LOAD_TIMEOUT_MS + 1000);
            });
            expect(await screen.findByText(en('msg.tryAgain'))).toBeTruthy();
            expectNoPlaceholder();
            queryClient.clear();
        });
    });
}
