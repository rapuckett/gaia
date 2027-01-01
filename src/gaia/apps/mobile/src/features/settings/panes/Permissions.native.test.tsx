// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { PRESSABLE_MIN_SIZE, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import Permissions from './Permissions';

// The web project's renderer can't mount react-native-web's DOM or the sheet host.
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('Permissions pane', () => {
    it('a 403 on the default-mode picker leaves Ask chosen and shows the translated PC-only notice', async () => {
        const client = createFakeClient({ defaultPermissionMode: 'ask', defaultModePcOnly: true });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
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
        await render(<Permissions />, { wrapper: wrap });
        await screen.findByText(/^New chats ask/);

        fireEvent.press(screen.getByTestId('permissions-default-mode-full_access'));
        fireEvent.press(await screen.findByText('Turn on full access for new chats'));

        await screen.findByText('Change this on the PC running GAIA.');
        expect(screen.getByRole('radio', { checked: true })).toBe(screen.getByTestId('permissions-default-mode-ask'));
        expect((await client.listAllPermissions()).default_mode).toBe('ask');
        queryClient.clear();
    });

    it('lists Ask, Auto and Full access, and choosing Auto saves it at once, without the full-access confirm', async () => {
        const client = createFakeClient({ defaultPermissionMode: 'ask' });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(<Permissions />, {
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
        await screen.findByText(/^New chats ask/);
        expect(screen.getAllByRole('radio').map((r) => r.props.accessibilityLabel ?? r.props['aria-label'])).toEqual(['Ask', 'Auto', 'Full access']);
        fireEvent.press(screen.getByTestId('permissions-default-mode-auto'));
        await screen.findByText(/^New chats run routine work/);
        expect(screen.queryByTestId('perm-confirm')).toBeNull();
        expect((await client.listAllPermissions()).default_mode).toBe('auto');
        queryClient.clear();
    });

    it.each([
        ['ask', false, false],
        ['auto', false, false],
        ['full_access', false, true],
        ['full_access', true, true],
    ] as const)('with %s as the start mode (changed on the PC only: %s), says that phone chats start in Ask: %s', async (mode, pcOnly, said) => {
        const client = createFakeClient({ defaultPermissionMode: mode, defaultModePcOnly: pcOnly });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(<Permissions />, {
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
        await screen.findByText(/Chats already open keep their mode\.$/);
        if (pcOnly) {
            fireEvent.press(screen.getByTestId('permissions-default-mode-ask'));
            await screen.findByText('Change this on the PC running GAIA.');
        }
        expect(screen.queryByText(/^Chats you start on a phone are the exception: they start in Ask/) !== null).toBe(said);
        queryClient.clear();
    });

    it.each([
        ['ask', true],
        ['auto', false],
        ['full_access', false],
    ] as const)('with %s as the start mode and nothing allowed, says every chat asks: %s', async (mode, said) => {
        const client = createFakeClient({ sessions: [], defaultPermissionMode: mode });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(<Permissions />, {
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
        await screen.findByText(/Chats already open keep their mode\.$/);
        expect(screen.queryByText(/^Every chat asks before acting/) !== null).toBe(said);
        queryClient.clear();
    });

    it('asks before Full access without promising it for chats started on a phone', async () => {
        const client = createFakeClient({ defaultPermissionMode: 'ask' });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(<Permissions />, {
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
        await screen.findByText(/^New chats ask/);
        fireEvent.press(screen.getByTestId('permissions-default-mode-full_access'));
        expect(await screen.findByText(/in every new chat except ones you start on a phone/)).toBeTruthy();
        fireEvent.press(screen.getByTestId('perm-confirm'));
        expect(await screen.findByTestId('permissions-phone-start')).toBeTruthy();
        queryClient.clear();
    });

    it('while a default-mode save runs, a spinner shows and the other segments are disabled instead of dropping taps', async () => {
        const client = createFakeClient({ defaultPermissionMode: 'ask' });
        let finish: () => void = () => undefined;
        const original = client.setDefaultPermissionMode.bind(client);
        client.setDefaultPermissionMode = (mode) => new Promise((resolve) => (finish = () => resolve(original(mode))));
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(<Permissions />, {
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
        await screen.findByText(/^New chats ask/);
        fireEvent.press(screen.getByTestId('permissions-default-mode-auto'));
        await waitFor(() => expect(screen.getByTestId('permissions-default-mode-ask').props['aria-disabled'] ?? screen.getByTestId('permissions-default-mode-ask').props.accessibilityState?.disabled).toBeTruthy());
        expect(screen.getByTestId('permissions-default-mode-auto').props['aria-disabled']).toBeFalsy();
        finish();
        await waitFor(() => expect(screen.getByTestId('permissions-default-mode-ask').props['aria-disabled']).toBeFalsy());
        queryClient.clear();
    });

    it('names Turn off Workspace on a chat in Workspace, and it takes the chat back to Ask', async () => {
        const client = createFakeClient({ sessions: [], defaultPermissionMode: 'ask', permissions: { w: 'workspace' }, workspaceFolders: { w: ['/Users/me/proj'] } });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(<Permissions />, {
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
        const turnOff = await screen.findByTestId('perm-chat-turn-off-w');
        expect(turnOff).toHaveTextContent('Turn off Workspace');
        expect(screen.getByText('Workspace')).toBeTruthy();
        expect(screen.getAllByRole('radio').map((r) => r.props.accessibilityLabel ?? r.props['aria-label'])).toEqual(['Ask', 'Auto', 'Full access']);
        fireEvent.press(turnOff);
        await screen.findByText(/^Every chat asks before acting/);
        expect((await client.getPermissions('w')).mode).toBe('ask');
        queryClient.clear();
    });

    it('shows no default-mode picker while the saved default is still loading', async () => {
        const client = { ...createFakeClient(), listAllPermissions: () => new Promise<never>(() => undefined) };
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(<Permissions />, {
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
        await screen.findByText('New chats start in');
        expect(screen.queryByTestId('permissions-default-mode')).toBeNull();
        expect(screen.queryAllByRole('radio')).toHaveLength(0);
        queryClient.clear();
    });

    it('renders the tap targets the screenshot harness uses', async () => {
        const client = createFakeClient({
            sessions: [{ id: 'a', title: 'Chat a', created_at: '2026-11-13T00:00:00Z', updated_at: '2026-11-13T00:00:00Z' }] as never,
            permissions: { a: 'full_access' },
            permissionGrants: { a: [{ key: 'shell:ls', label: 'ls' }, { key: 'shell:pwd', label: 'pwd' }] },
            defaultPermissionMode: 'ask',
        });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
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
        await render(<Permissions />, { wrapper: wrap });
        expect(await screen.findByTestId('perm-grant-revoke-a-0')).toBeTruthy();
        expect(screen.getByTestId('perm-grant-revoke-a-1')).toBeTruthy();
        fireEvent.press(screen.getByTestId('permissions-default-mode-full_access'));
        expect(await screen.findByTestId('perm-confirm')).toBeTruthy();
        fireEvent.press(screen.getByTestId('perm-confirm'));
        fireEvent.press(await screen.findByTestId('perm-chat-menu-a'));
        expect(await screen.findByTestId('perm-chat-turn-off-full')).toBeTruthy();
        expect(screen.getByTestId('perm-chat-revoke-all')).toBeTruthy();
        queryClient.clear();
    });

    it("a failed list shows our sentence and puts the PC's text on a left-to-right detail line", async () => {
        const client = { ...createFakeClient(), listAllPermissions: () => Promise.reject(new GaiaApiError(500, 'permissions table is locked')) };
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(<Permissions />, {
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
        await screen.findByText("Something went wrong on your PC.");
        const detail = screen.getByText('permissions table is locked') as unknown as { props: { style: { writingDirection?: string } } };
        expect(detail.props.style.writingDirection).toBe('ltr');
        queryClient.clear();
    });

    it('a chat without a menu keeps the trailing slot, so titles line up', async () => {
        const client = createFakeClient({
            permissionGrants: { a: [{ key: 'k1', label: 'ls' }, { key: 'k2', label: 'pwd' }], c: [{ key: 'k', label: 'ls' }] },
        });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(<Permissions />, {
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
        const slot = await screen.findByTestId('permissions-row-menu-slot');
        expect(StyleSheet.flatten(slot.props.style).width).toBe(PRESSABLE_MIN_SIZE);
        queryClient.clear();
    });

    it('a grant reads its tool kind from the catalog, and an unknown tool shows no kind line', async () => {
        const client = createFakeClient({
            sessions: [{ id: 'a', title: 'Chat a', created_at: '2026-11-13T00:00:00Z', updated_at: '2026-11-13T00:00:00Z' }] as never,
            permissions: { a: 'ask' },
            permissionGrants: {
                a: [
                    { key: 'run_shell_command:ls', label: 'ls' },
                    { key: 'run_python', label: 'Python snippets' },
                    { key: 'mystery_tool:x', label: 'x' },
                    { key: 'file_change:/p/*', label: 'changes to files in /p' },
                ],
            },
            defaultPermissionMode: 'ask',
        });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrap = ({ children }: { children: ReactNode }) => (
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
        await render(<Permissions />, { wrapper: wrap });
        expect(await screen.findByText('Run commands')).toBeTruthy();
        expect(screen.getByText('Run Python code')).toBeTruthy();
        expect(screen.queryByText(/mystery_tool|file_change|\.active|Running command/)).toBeNull();
        expect(screen.getAllByText(/^Run /)).toHaveLength(2);
        queryClient.clear();
    });
});
