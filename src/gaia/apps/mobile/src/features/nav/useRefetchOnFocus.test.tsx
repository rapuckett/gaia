// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import { useEffect, type ReactNode } from 'react';

import { harnessKeys, memoryKeys, modelMenuKeys, permissionsKeys, runModeKeys } from '@/data';

import { COMPOSER_FOCUS_KEYS, DOCUMENTS_FOCUS_KEYS, MEMORY_FOCUS_KEYS, NEW_CHAT_FOCUS_KEYS, SETTINGS_FOCUS_KEYS } from './focusKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

// A focus event the test fires by hand; the screen starts focused, as on mount.
const mockFocusListeners = new Set<() => void>();
jest.mock('expo-router', () => {
    const { useEffect: mockEffect } = jest.requireActual('react');
    return { useIsFocused: () => true,
        useFocusEffect: (cb: () => void) => {
            mockEffect(() => {
                cb();
                mockFocusListeners.add(cb);
                return () => mockFocusListeners.delete(cb);
            }, [cb]);
        },
    };
});

const refocus = () => act(async () => mockFocusListeners.forEach((cb) => cb()));

function Probe({ keys }: { keys: readonly (readonly unknown[])[] }) {
    useRefetchOnFocus(keys);
    useEffect(() => undefined, []);
    return null;
}

async function setup(keys: readonly (readonly unknown[])[]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const spy = jest.spyOn(client, 'refetchQueries').mockResolvedValue(undefined);
    const wrap = (node: ReactNode) => <QueryClientProvider client={client}>{node}</QueryClientProvider>;
    const view = await render(wrap(<Probe keys={keys} />));
    return { spy, view, client };
}

afterEach(() => mockFocusListeners.clear());

describe('useRefetchOnFocus', () => {
    it('skips the mount, then refetches every key each time the screen regains focus', async () => {
        const { spy, view, client } = await setup([harnessKeys.all, runModeKeys.all]);
        expect(spy).not.toHaveBeenCalled();
        await refocus();
        expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual([harnessKeys.all, runModeKeys.all]);
        await refocus();
        expect(spy).toHaveBeenCalledTimes(4);
        await view.unmount();
        client.clear();
    });

    it.each([
        ['chat', COMPOSER_FOCUS_KEYS, [runModeKeys.all, modelMenuKeys.active, harnessKeys.all]],
        ['new chat', NEW_CHAT_FOCUS_KEYS, [runModeKeys.all, modelMenuKeys.active, harnessKeys.all, permissionsKeys.overview]],
        ['Documents', DOCUMENTS_FOCUS_KEYS, [harnessKeys.all]],
        ['Memory', MEMORY_FOCUS_KEYS, [harnessKeys.all, memoryKeys.all]],
        ['Settings', SETTINGS_FOCUS_KEYS, [harnessKeys.all, runModeKeys.all, modelMenuKeys.active]],
    ])('%s re-reads its keys on focus', async (_name, keys, expected) => {
        const { spy, view, client } = await setup(keys);
        await refocus();
        expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual(expected);
        await view.unmount();
        client.clear();
    });
});
