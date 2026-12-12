// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createHttpClient } from '@/api/http';
import { GaiaClientProvider } from '@/data';
import { createRecordingFetch, jsonResponse, type RecordedCall } from '@/test-support/fakeFetch';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import Permissions from './Permissions';

// The PC's route (src/gaia/ui/routers/chat.py `remove_saved_grants`): DELETE /api/chat/permissions/saved, `?key=` for
// one and no query for all, no body, guarded by require_pc_or_allowed_device. The PC's list confirms neither.

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const BASE = 'http://192.168.1.20:4200';
const LONG = '/Users/Shared/projects/gaia/src/gaia/apps/mobile/src/features/settings/panes/AVeryLongFileNameWithNoSpacesAtAllInIt.tsx';
const SAVED = [
    { key: 'run_shell_command:git status', label: 'git status', at: 1 },
    { key: `write_file:${LONG}`, label: LONG, at: 2 },
];
const REFUSED = "Do this on the PC running GAIA or on a paired device the PC allowed. It isn't allowed over mobile access or from another computer.";

function mount({ saved = SAVED, refuse = false }: { saved?: typeof SAVED; refuse?: boolean } = {}) {
    let held = [...saved];
    const { fetch, calls } = createRecordingFetch((call) => {
        const url = new URL(call.url);
        if (call.method === 'DELETE' && url.pathname === '/api/chat/permissions/saved') {
            if (refuse) return jsonResponse({ detail: REFUSED }, 403);
            const key = url.searchParams.get('key');
            held = key === null ? [] : held.filter((g) => g.key !== key);
            return jsonResponse({ saved: held });
        }
        if (url.pathname === '/api/chat/permissions') return jsonResponse({ default_mode: 'ask', sessions: [], saved: held });
        if (url.pathname === '/api/sessions') return jsonResponse({ sessions: [], total: 0 });
        return jsonResponse({ detail: 'unexpected' }, 404);
    });
    const client = createHttpClient({ baseUrl: BASE, token: 'tok-1', fetch });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                    <ThemeProvider>
                        <SheetHost>{children}</SheetHost>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
    return { calls, queryClient, wrapper };
}

const deletes = (calls: RecordedCall[]) => calls.filter((c) => c.method === 'DELETE');
// A label is wrapped in direction marks, so match around them.
const label = (text: string) => new RegExp(`^\\W*${text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\W*$`);

describeNative('Settings > Permissions: allowed in every chat', () => {
    it('lists each saved answer with its own Remove, and Remove all past one', async () => {
        const { calls, queryClient, wrapper } = mount();
        await render(<Permissions />, { wrapper });
        expect(await screen.findByText('Allowed in every chat')).toBeTruthy();
        expect(screen.getByText(label('git status'))).toBeTruthy();
        expect(screen.getByText(label(LONG))).toBeTruthy();
        expect(screen.getByLabelText('Remove git status')).toBeTruthy();
        expect(screen.getByTestId('saved-grants-remove-all')).toBeTruthy();
        // Nothing said "nothing has extra access" while answers are allowed in every chat.
        expect(screen.queryByText('Every chat asks before acting, and nothing is allowed without asking.')).toBeNull();
        expect(deletes(calls)).toEqual([]);
        queryClient.clear();
    });

    it('wraps a long path in its own column, so Remove keeps its width on a 390 pt screen', async () => {
        const { queryClient, wrapper } = mount();
        await render(<Permissions />, { wrapper });
        await screen.findByText(label(LONG));
        expect(StyleSheet.flatten(screen.getByTestId('saved-grant-label-1').props.style)).toMatchObject({ flex: 1, minWidth: 0 });
        expect(screen.getByText(label(LONG)).props.numberOfLines).toBeUndefined();
        expect(StyleSheet.flatten(screen.getByTestId('saved-grant-remove-slot-1').props.style)).toMatchObject({ flexShrink: 0 });
        expect(screen.getByTestId('saved-grant-remove-1')).toBeTruthy();
        queryClient.clear();
    });

    it('Remove sends DELETE /api/chat/permissions/saved?key=<that key> with no body, and the other stays', async () => {
        const { calls, queryClient, wrapper } = mount();
        await render(<Permissions />, { wrapper });
        await screen.findByText(label('git status'));
        await fireEvent.press(screen.getByTestId('saved-grant-remove-0'));
        await waitFor(() => expect(deletes(calls)).toHaveLength(1));
        expect(deletes(calls)[0]).toMatchObject({
            method: 'DELETE',
            url: `${BASE}/api/chat/permissions/saved?key=run_shell_command%3Agit%20status`,
            headers: { Authorization: 'Bearer tok-1' },
            body: undefined,
        });
        await waitFor(() => expect(screen.queryByText(label('git status'))).toBeNull());
        expect(screen.getByText(label(LONG))).toBeTruthy();
        queryClient.clear();
    });

    it('Remove all sends one DELETE with no key and no confirm step, and the list says nothing is saved', async () => {
        const { calls, queryClient, wrapper } = mount();
        await render(<Permissions />, { wrapper });
        await screen.findByText(label('git status'));
        await fireEvent.press(screen.getByTestId('saved-grants-remove-all'));
        await waitFor(() => expect(deletes(calls)).toHaveLength(1));
        expect(deletes(calls)[0]).toMatchObject({ method: 'DELETE', url: `${BASE}/api/chat/permissions/saved`, body: undefined });
        expect(await screen.findByText(/^Nothing is allowed in every chat\./)).toBeTruthy();
        queryClient.clear();
    });

    it('offers no Remove all for a single answer', async () => {
        const { queryClient, wrapper } = mount({ saved: [SAVED[0]!] });
        await render(<Permissions />, { wrapper });
        await screen.findByText(label('git status'));
        expect(screen.queryByTestId('saved-grants-remove-all')).toBeNull();
        queryClient.clear();
    });

    it('a 403 on Remove keeps the list, takes Remove away and shows the PC-only notice', async () => {
        const { calls, queryClient, wrapper } = mount({ refuse: true });
        await render(<Permissions />, { wrapper });
        await screen.findByText(label('git status'));
        await fireEvent.press(screen.getByTestId('saved-grant-remove-0'));
        await waitFor(() => expect(deletes(calls)).toHaveLength(1));
        expect(await screen.findByTestId('saved-grants-pc-only')).toHaveTextContent('Change this on the PC running GAIA.');
        expect(screen.getByText(label('git status'))).toBeTruthy();
        expect(screen.queryByTestId('saved-grant-remove-0')).toBeNull();
        expect(screen.queryByTestId('saved-grants-remove-all')).toBeNull();
        expect(screen.queryByTestId('permissions-error')).toBeNull();
        queryClient.clear();
    });
});
