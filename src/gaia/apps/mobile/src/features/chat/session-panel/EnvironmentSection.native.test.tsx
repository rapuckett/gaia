// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { isolate } from '@webui/i18n/registry';

import type { SessionEnvironment } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { AX_FONT_SCALE, atFontScale } from '@/test-support/fontScale';
import { ThemeProvider } from '@/ui';

import { EnvironmentSection } from './EnvironmentSection';
import { useSessionPanelStore } from './panelStore';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const ENV: SessionEnvironment = {
    session_id: 's1',
    folders: [
        { path: '/Users/me/Reports', name: 'Reports', kind: 'folder', source: 'added', removable: true },
        { path: '/Users/me/.gaia/documents', name: 'documents', kind: 'folder', source: 'gaia_documents', removable: false },
    ],
    removed: [],
    internet: true,
    enforced: true,
    internet_enforced: true,
};

function wrapper(client: ReturnType<typeof createFakeClient>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Wrapper({ children }: { children: ReactNode }) {
        return (
            <QueryClientProvider client={queryClient}>
                <GaiaClientProvider client={client}>
                    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
                        <ThemeProvider>{children}</ThemeProvider>
                    </SafeAreaProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        );
    }
    return Wrapper;
}

describeNative('Environment: a folder’s name', () => {
    afterEach(() => jest.restoreAllMocks());
    const NAME = 'Quarterly reports for the planning offsite';
    const env: SessionEnvironment = { ...ENV, folders: [{ path: `/Users/me/${NAME}`, name: NAME, kind: 'folder', source: 'added', removable: true }] };

    it.each([[1, 1], [AX_FONT_SCALE, undefined]])('at text scale %s keeps to %s lines, never cut short of that', async (scale, lines) => {
        atFontScale(scale!);
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(createFakeClient({ environments: { s1: env } })) });
        const row = within(await screen.findByTestId(`environment-folder-/Users/me/${NAME}`));
        // Fenced as the name; the path under it repeats the words, cut folder by folder.
        expect(row.getByText(isolate(NAME, 'ltr')).props.numberOfLines).toBe(lines);
    });
});

describeNative('Environment: removing a folder', () => {
    it('asks first, and only the confirmation sends the removal', async () => {
        const client = createFakeClient({ environments: { s1: ENV } });
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(client) });
        expect(await screen.findByText(/^.?Reports.?$/)).toBeTruthy();
        expect(screen.queryByTestId('environment-remove-/Users/me/.gaia/documents')).toBeNull();

        await fireEvent.press(screen.getByTestId('environment-remove-/Users/me/Reports'));
        expect(client.environmentChanges).toEqual([]);

        await fireEvent.press(screen.getByTestId('environment-remove-confirm'));
        expect(await screen.findByText(/Removed: .?Reports/)).toBeTruthy();
        expect(client.environmentChanges).toEqual([{ sessionId: 's1', remove: '/Users/me/Reports' }]);
    });

    it('adds the folder the picker is on, and not one the PC refuses', async () => {
        const listing = (path: string, folder_refusal: string | null) => ({ current_path: path, parent_path: null, entries: [], quick_links: [], folder_refusal });
        const client = createFakeClient({ environments: { s1: ENV }, fileFolders: { '': listing('/Users/me', 'That is your whole user folder.') } });
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(client) });
        await fireEvent.press(await screen.findByTestId('environment-add-folder'));
        expect(await screen.findByText('That is your whole user folder.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('folder-picker-use'));
        expect(client.environmentChanges).toEqual([]);

        client.browseFiles = async () => listing('/Users/me/Taxes', null);
        await fireEvent.press(screen.getByText('Go'));
        await waitFor(() => expect(screen.getByDisplayValue('/Users/me/Taxes')).toBeTruthy());
        await fireEvent.press(screen.getByTestId('folder-picker-use'));
        expect(await screen.findByTestId('environment-add-folder')).toBeTruthy();
        expect(client.environmentChanges).toEqual([{ sessionId: 's1', add: '/Users/me/Taxes' }]);
    });
});

describeNative('Environment: a folder the PC won\'t give this phone', () => {
    const refuse = (client: ReturnType<typeof createFakeClient>, body: Record<string, unknown> | null) => {
        client.addEnvironmentFolder = async () => {
            throw new GaiaApiError(403, 'The PC refused it.', undefined, undefined, body);
        };
    };
    const pick = async (client: ReturnType<typeof createFakeClient>) => {
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(client) });
        await fireEvent.press(await screen.findByTestId('environment-add-folder'));
        await screen.findByDisplayValue('/Users/me/.ssh');
        await fireEvent.press(screen.getByTestId('folder-picker-use'));
    };
    const listing = { current_path: '/Users/me/.ssh', parent_path: null, entries: [], quick_links: [], folder_refusal: null };
    afterEach(() => useSessionPanelStore.getState().setEnvPicking(false));

    it('words a coded refusal in the picker, with the PC\'s reason on its own line', async () => {
        const client = createFakeClient({ environments: { s1: ENV }, fileFolders: { '': listing } });
        refuse(client, { code: 'device_folder_withheld', message: 'The PC refused it.' });
        await pick(client);
        const notice = await screen.findByTestId('folder-picker-error');
        expect(within(notice).getByText(/GAIA can't use this folder from a phone because it holds passwords or keys/)).toBeTruthy();
        expect(within(notice).getByText('The PC refused it.')).toBeTruthy();
        expect(screen.queryByTestId('environment-add-pc-only')).toBeNull();
    });

    it('keeps "change this on your PC" for a 403 with no folder code', async () => {
        const client = createFakeClient({ environments: { s1: ENV }, fileFolders: { '': listing } });
        refuse(client, null);
        await pick(client);
        expect(await screen.findByTestId('environment-add-pc-only')).toBeTruthy();
        expect(screen.queryByTestId('folder-picker-error')).toBeNull();
    });
});

describeNative('Environment: a failed folder read', () => {
    it('says it in one sentence and puts the PC\'s raw reason on its own line', async () => {
        const client = createFakeClient({ sessions: [] });
        await render(<EnvironmentSection sessionId="missing" live={false} />, { wrapper: wrapper(client) });
        expect(await screen.findByText(/^.?Couldn't read this chat's folders\..?$/)).toBeTruthy();
        expect(screen.getByText('Session not found')).toBeTruthy();
    });
});

describeNative('Environment: a failed folder removal', () => {
    it('puts the PC\'s raw reason on its own line, under a sentence without it', async () => {
        const client = createFakeClient({ environments: { s1: ENV } });
        client.removeEnvironmentFolder = async () => {
            throw new GaiaApiError(500, 'disk is read-only');
        };
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(client) });
        await fireEvent.press(await screen.findByTestId('environment-remove-/Users/me/Reports'));
        await fireEvent.press(screen.getByTestId('environment-remove-confirm'));
        const notice = await screen.findByTestId('environment-remove-error');
        expect(within(notice).getByText(/Couldn't remove that folder\./)).toBeTruthy();
        expect(within(notice).getByText('disk is read-only')).toBeTruthy();
        expect(within(notice).queryByText(/Couldn't remove that folder\..*disk is read-only/)).toBeNull();
    });
});

describeNative('Environment: the full-access note while a prompt waits', () => {
    const note = 'Full access starts from the next step. The question already waiting still needs your answer.';
    const show = async (permissions: Record<string, 'ask' | 'full_access'>, promptWaiting: boolean) => {
        const client = createFakeClient({ environments: { s1: ENV }, permissions });
        await render(<EnvironmentSection sessionId="s1" live={false} promptWaiting={promptWaiting} />, { wrapper: wrapper(client) });
        await screen.findByText(/^.?Reports.?$/);
    };

    it('shows only in full access with a prompt waiting', async () => {
        await show({ s1: 'full_access' }, true);
        expect(await screen.findByTestId('environment-full-pending')).toBeTruthy();
        expect(screen.getByText(note)).toBeTruthy();
    });

    it('stays away without a waiting prompt', async () => {
        await show({ s1: 'full_access' }, false);
        await screen.findByText('Full access');
        expect(screen.queryByTestId('environment-full-pending')).toBeNull();
    });

    it('stays away when the chat asks first', async () => {
        await show({ s1: 'ask' }, true);
        expect(screen.queryByTestId('environment-full-pending')).toBeNull();
    });
});

describeNative('Environment: Workspace', () => {
    it("offers the PC's four modes in its order, turns Workspace on in one tap, and says why commands still ask", async () => {
        const client = createFakeClient({ environments: { s1: ENV }, workspaceFolders: { s1: ['/Users/me/Reports'] }, commandsAsk: 'unsupported_os' });
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(client) });
        const group = await screen.findByTestId('environment-permission-modes');
        const radios = within(group).getAllByRole('radio');
        expect(radios.map((r) => r.props.accessibilityLabel)).toEqual(['Ask', 'Auto', 'Workspace', 'Full access']);
        // A mode that has no room beside the others takes the next row instead of being cut.
        expect(StyleSheet.flatten(group.props.style).flexWrap).toBe('wrap');
        // On two rows each mode is a 44 pt row of its own, so a tap lands on the one under it; back on one row, the small pill returns.
        await fireEvent(group, 'layout', { nativeEvent: { layout: { height: 52 } } });
        expect(JSON.stringify(screen.toJSON())).toContain('"paddingHorizontal":10,"minHeight":44');
        await fireEvent(group, 'layout', { nativeEvent: { layout: { height: 48 } } });
        expect(JSON.stringify(screen.toJSON())).not.toContain('"paddingHorizontal":10,"minHeight":44');

        await fireEvent.press(radios[2]!);
        await waitFor(() => expect(within(group).getByRole('radio', { name: 'Workspace' })).toBeChecked());
        expect(useSessionPanelStore.getState().envConfirm).toBeNull();
        expect((await client.getPermissions('s1')).mode).toBe('workspace');
        expect(screen.getByTestId('environment-commands-ask')).toHaveTextContent(/no sandbox for them on this operating system/);
    });

    it("keeps Ask and shows the PC's refusal for a chat with no folders", async () => {
        const client = createFakeClient({ environments: { s1: { ...ENV, folders: [] } } });
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(client) });
        const group = await screen.findByTestId('environment-permission-modes');
        await fireEvent.press(within(group).getByRole('radio', { name: 'Workspace' }));
        expect(await screen.findByTestId('environment-mode-error')).toHaveTextContent(/Add a folder to this chat first/);
        expect(screen.queryByText(/Something went wrong on your PC/)).toBeNull();
        expect(within(group).getByRole('radio', { name: 'Ask' })).toBeChecked();
        expect((await client.getPermissions('s1')).mode).toBe('ask');
    });
});

describeNative('Environment: a failed mode change that is not a refusal', () => {
    it('keeps the generic heading for a 500', async () => {
        const client = createFakeClient({ environments: { s1: ENV }, workspaceFolders: { s1: ['/Users/me/Reports'] } });
        client.setPermissionMode = async () => {
            throw new GaiaApiError(500, 'disk is read-only');
        };
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(client) });
        const group = await screen.findByTestId('environment-permission-modes');
        await fireEvent.press(within(group).getByRole('radio', { name: 'Workspace' }));
        const notice = await screen.findByTestId('environment-mode-error');
        expect(within(notice).getByText('disk is read-only')).toBeTruthy();
        expect(within(notice).queryByText(/Add a folder/)).toBeNull();
    });
});

describeNative('Environment: git row', () => {
    const repo = (uncommitted: string[]) => ({
        root: '/Users/me/Quarterly reports', branch: 'main', remote: 'origin', default_branch: 'main', gh: true, files: [], uncommitted, ignored: [], draft: { title: 't', body: 'b' }, pr_blocked: null,
    });

    it('shows the repo, its branch and how many files are uncommitted', async () => {
        const client = createFakeClient({ environments: { s1: ENV }, sessionGit: { s1: { available: true, repos: [repo(['a.md', 'b.md'])] } } });
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(client) });
        const row = await screen.findByTestId('environment-repo-/Users/me/Quarterly reports');
        expect(within(row).getByText(/Quarterly reports/)).toBeTruthy();
        expect(within(row).getByText(/main/)).toBeTruthy();
        expect(within(row).getByText(/^.?2.? uncommitted$/)).toBeTruthy();
    });

    it('shows nothing when the chat has no repository', async () => {
        const client = createFakeClient({ environments: { s1: ENV } });
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(client) });
        await screen.findByText(/^.?Reports.?$/);
        expect(screen.queryByTestId(/environment-repo-/)).toBeNull();
    });
});

describeNative('Environment at the largest text sizes', () => {
    afterEach(() => jest.restoreAllMocks());

    it('puts a folder\'s path under its name, breaking only between folders', async () => {
        atFontScale(3.1);
        await render(<EnvironmentSection sessionId="s1" live={false} />, { wrapper: wrapper(createFakeClient({ environments: { s1: ENV } })) });
        const row = await screen.findByTestId('environment-folder-/Users/me/Reports');
        for (const part of ['/Users/', 'me/', 'Reports']) {
            expect(within(row).getAllByText(part).at(-1)!.props.numberOfLines).toBe(1);
        }
    });
});
