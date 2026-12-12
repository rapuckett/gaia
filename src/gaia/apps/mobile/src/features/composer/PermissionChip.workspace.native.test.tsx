// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { CommandsAskReason } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider, modelMenuKeys, usePermissionMode } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { PermissionChip } from './PermissionChip';

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

/** The chip as the chat screen wires it: the saved mode from the PC, saves through the same query. */
function ChatChip({ queryClient }: { queryClient: QueryClient }) {
    const p = usePermissionMode('s1');
    return (
        <PermissionChip
            mode={p.mode ?? null}
            readFailed={p.readFailed}
            commandsAsk={p.commandsAsk}
            onChange={(mode) => p.set.mutateAsync(mode)}
            onReread={() => queryClient.refetchQueries({ queryKey: modelMenuKeys.permissions('s1') }, { throwOnError: true })}
            initialOpen
        />
    );
}

/** The chip sits under the open menu, which hides it from the accessibility tree. */
const chipLabel = () => {
    const chip = screen.getByTestId('permission-chip', { includeHiddenElements: true });
    return chip.props['aria-label'] ?? chip.props.accessibilityLabel;
};

async function renderChip(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    await render(<ChatChip queryClient={queryClient} />, {
        wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>
                            <SheetHost>{children}</SheetHost>
                        </ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        ),
    });
    await waitFor(() => expect(chipLabel()).toBe('Permission mode: ask before acting'));
    return queryClient;
}

describeNative('Workspace on the permission chip', () => {
    it("lists the PC's four modes in its order, and turns Workspace on in one tap, without the full-access confirm", async () => {
        const client = createFakeClient({ sessions: [], workspaceFolders: { s1: ['/Users/me/proj'] } });
        const queryClient = await renderChip(client);
        const ids = screen.getAllByTestId(/^permission-(ask|auto|workspace|full_access)$/).map((r) => r.props.testID);
        expect(ids).toEqual(['permission-ask', 'permission-auto', 'permission-workspace', 'permission-full_access']);
        screen.getByText(/^Edits files and runs commands in this chat's folders without asking/);

        await fireEvent.press(screen.getByTestId('permission-workspace'));
        await waitFor(() => expect(chipLabel()).toBe('Permission mode: workspace'));
        expect(screen.queryByTestId('permission-confirm')).toBeNull();
        expect(await client.getPermissions('s1')).toMatchObject({ mode: 'workspace', workspace_folders: ['/Users/me/proj'], commands_ask: null });
        expect(screen.queryByTestId('permission-commands-ask')).toBeNull();
        queryClient.clear();
    });

    it.each<[CommandsAskReason, RegExp]>([
        ['not_installed', /install bubblewrap/],
        ['unsupported_os', /no sandbox for them on this operating system/],
        ['blocked', /doesn't allow the sandbox/],
    ])('says why commands still ask (%s), keeping the menu up to show it', async (reason, words) => {
        const client = createFakeClient({ sessions: [], workspaceFolders: { s1: ['/Users/me/proj'] }, commandsAsk: reason });
        const queryClient = await renderChip(client);
        await fireEvent.press(screen.getByTestId('permission-workspace'));
        expect(await screen.findByTestId('permission-commands-ask')).toHaveTextContent(words);
        expect(screen.getByTestId('permission-cancel')).toBeTruthy();
        queryClient.clear();
    });

    it('puts the note right after the Workspace row, before Full access', async () => {
        const client = createFakeClient({ sessions: [], workspaceFolders: { s1: ['/Users/me/proj'] }, commandsAsk: 'not_installed' });
        const queryClient = await renderChip(client);
        await fireEvent.press(screen.getByTestId('permission-workspace'));
        await screen.findByTestId('permission-commands-ask');
        const order = [...JSON.stringify(screen.toJSON()).matchAll(/"testID":"(permission-[a-z_-]+)"/g)].map((m) => m[1]);
        const i = order.indexOf('permission-workspace');
        expect(order.slice(i, i + 3)).toEqual(['permission-workspace', 'permission-commands-ask', 'permission-full_access']);
        queryClient.clear();
    });

    it("shows the PC's refusal for a chat with no folders and stays in Ask", async () => {
        const client = createFakeClient({ sessions: [] });
        const queryClient = await renderChip(client);
        await fireEvent.press(screen.getByTestId('permission-workspace'));
        expect(await screen.findByText(/Add a folder to this chat first/)).toBeTruthy();
        expect(screen.queryByText(/Something went wrong on your PC/)).toBeNull();
        expect(chipLabel()).toBe('Permission mode: ask before acting');
        expect((await client.getPermissions('s1')).mode).toBe('ask');
        queryClient.clear();
    });

    it("keeps the heading, with the PC's words on a detail line, for a 500", async () => {
        const client = createFakeClient({ sessions: [], workspaceFolders: { s1: ['/Users/me/proj'] } });
        client.setPermissionMode = async () => {
            throw new GaiaApiError(500, 'disk is read-only');
        };
        const queryClient = await renderChip(client);
        await fireEvent.press(screen.getByTestId('permission-workspace'));
        expect(await screen.findByText(/Something went wrong on your PC/)).toBeTruthy();
        expect(screen.getByText('disk is read-only')).toBeTruthy();
        queryClient.clear();
    });
});
