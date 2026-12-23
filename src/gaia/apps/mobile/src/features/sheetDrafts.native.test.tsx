// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { NavigationContext } from 'expo-router/build/react-navigation/native/index';
import { useState, type ReactNode } from 'react';
import { Platform, Pressable, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { ConnectorRow, GitRepo } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { sheetDrafts } from '@/ui/overlays/sheetDrafts';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { ChatRowSheets, type RowSheet } from './chats/ChatRowSheets';
import type { ChatRow } from './chats/chatList';
import { GitSheet } from './chat/changes/GitSheet';
import { ConnectorSetupSheet } from './connectors/ConnectorSetupSheet';
import { NewGoalSheet } from './memory/goals/NewGoalSheet';
import { NewScheduleSheet } from './schedules/NewScheduleSheet';
import { AddSkillsSheet } from './skills/AddSkillsSheet';

const t = translator('en');
const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const FRAME = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

function fakeNavigation() {
    const listeners = new Set<() => void>();
    return {
        navigation: {
            addListener: (type: string, fn: () => void) => {
                if (type === 'blur') listeners.add(fn);
                return () => listeners.delete(fn);
            },
        },
        blur: () => act(async () => listeners.forEach((fn) => fn())),
    };
}

let nav = fakeNavigation();
beforeEach(() => {
    nav = fakeNavigation();
    sheetDrafts.reset();
});
afterEach(() => act(() => sheetStore.reset()));

function wrapper({ children }: { children: ReactNode }) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={createFakeClient()}>
                <SafeAreaProvider initialMetrics={FRAME}>
                    <ThemeProvider>
                        <NavigationContext.Provider value={nav.navigation as never}>
                            <SheetHost>{children}</SheetHost>
                        </NavigationContext.Provider>
                    </ThemeProvider>
                </SafeAreaProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

/** The caller screen: it stays mounted and holds `open`; a button reopens the sheet. */
function Always({ sheet }: { sheet: (open: boolean, close: () => void) => ReactNode }) {
    const [open, setOpen] = useState(true);
    return (
        <>
            <Pressable testID="reopen" onPress={() => setOpen(true)}>
                <Text>reopen</Text>
            </Pressable>
            {sheet(open, () => setOpen(false))}
        </>
    );
}

/** A sheet its caller mounts only while it is shown. */
function Mounted({ sheet }: { sheet: (close: () => void) => ReactNode }) {
    const [shown, setShown] = useState(true);
    return (
        <>
            <Pressable testID="reopen" onPress={() => setShown(true)}>
                <Text>reopen</Text>
            </Pressable>
            {shown ? sheet(() => setShown(false)) : null}
        </>
    );
}

// A closed sheet animates out before the next one can show; reopen only once it is gone.
const reopen = async () => {
    await waitFor(() => expect(sheetStore.getState().active).toBeUndefined());
    await fireEvent.press(screen.getByTestId('reopen', { includeHiddenElements: true }));
};

describeNative('a sheet closed by leaving its screen keeps what was typed', () => {
    it('new goal: blur keeps the draft; Cancel drops it', async () => {
        await render(<Always sheet={(open, close) => <NewGoalSheet open={open} onClose={close} />} />, { wrapper });
        await fireEvent.changeText(await screen.findByTestId('goals-create-title'), 'Learn Rust');
        await nav.blur();
        await reopen();
        expect((await screen.findByTestId('goals-create-title')).props.value).toBe('Learn Rust');
        await fireEvent.press(screen.getByText(t.bare('mem.cancel')));
        await reopen();
        expect((await screen.findByTestId('goals-create-title')).props.value).toBe('');
    });

    it('new schedule: blur keeps the draft; Cancel drops it', async () => {
        await render(<Always sheet={(open, close) => <NewScheduleSheet open={open} onClose={close} />} />, { wrapper });
        await fireEvent.changeText(await screen.findByPlaceholderText(t.bare('schedules.namePlaceholder')), 'morning');
        await nav.blur();
        await reopen();
        expect((await screen.findByPlaceholderText(t.bare('schedules.namePlaceholder'))).props.value).toBe('morning');
        await fireEvent.press(screen.getByText(t('schedules.cancel')));
        await reopen();
        expect((await screen.findByPlaceholderText(t.bare('schedules.namePlaceholder'))).props.value).toBe('');
    });

    it('skill link: blur keeps the link; Cancel drops it', async () => {
        const label = 'Link to a skill or skills library';
        await render(<Always sheet={(open, close) => <AddSkillsSheet open={open} onClose={close} />} />, { wrapper });
        await fireEvent.changeText(await screen.findByLabelText(label), 'https://github.com/acme/skills');
        await nav.blur();
        await reopen();
        expect((await screen.findByLabelText(label)).props.value).toBe('https://github.com/acme/skills');
        await fireEvent.press(screen.getByText(t('settings.skills.link.cancel')));
        await reopen();
        expect((await screen.findByLabelText(label)).props.value).toBe('');
    });

    it('chat rename: blur keeps the new title; Cancel drops it', async () => {
        const row = { id: 'c1', title: 'Trip' } as ChatRow;
        const label = t('row.renameAria', { title: 'Trip' });
        function Rename() {
            const [target, setTarget] = useState<RowSheet | null>({ row, mode: 'rename' });
            return (
                <>
                    <Pressable testID="reopen" onPress={() => setTarget({ row, mode: 'rename' })}>
                        <Text>reopen</Text>
                    </Pressable>
                    <ChatRowSheets target={target} onTarget={setTarget} onRename={() => {}} onChangeIcon={() => Promise.resolve()} onSetPinned={() => {}} onDelete={() => {}} onCopy={() => {}} />
                </>
            );
        }
        await render(<Rename />, { wrapper });
        await fireEvent.changeText(await screen.findByLabelText(label), 'Trip to Oslo');
        await nav.blur();
        await reopen();
        expect((await screen.findByLabelText(label)).props.value).toBe('Trip to Oslo');
        await fireEvent.press(screen.getByText(t('row.cancelRename')));
        await reopen();
        expect((await screen.findByLabelText(label)).props.value).toBe('Trip');
    });

    it('commit message: blur keeps the edit; Cancel drops it', async () => {
        const repo = { root: '/w/gaia', branch: 'main', remote: null, files: [], uncommitted: ['a.ts'], ignored: [], draft: { title: 'Update', body: '' } } as unknown as GitRepo;
        await render(<Mounted sheet={(close) => <GitSheet kind="commit" repo={repo} onClose={close} onRun={async () => ''} onDone={() => {}} />} />, { wrapper });
        await fireEvent.changeText(await screen.findByTestId('git-sheet-title'), 'Fix the thing');
        await nav.blur();
        await reopen();
        expect((await screen.findByTestId('git-sheet-title')).props.value).toBe('Fix the thing');
        await fireEvent.press(screen.getByTestId('git-sheet-cancel'));
        await reopen();
        expect((await screen.findByTestId('git-sheet-title')).props.value).toBe('Update');
    });

    it('OAuth client: the client ID survives a blur, the secret never does, and Close drops both', async () => {
        const connector = {
            id: 'google',
            display_name: 'Google',
            type: 'oauth',
            configured: false,
            configurable: false,
            oauth_client: { source: null, client_id: null, has_secret: false },
            oauth_setup_fields: [
                { key: 'client_id', label: 'OAuth Client ID', kind: 'text', required: true, placeholder: '', help_md: '' },
                { key: 'client_secret', label: 'OAuth Client Secret', kind: 'secret', required: true, placeholder: '', help_md: '' },
            ],
        } as unknown as ConnectorRow;
        const sheet = (close: () => void) => <ConnectorSetupSheet connector={connector} form="oauthClient" onClose={close} onSaved={() => {}} />;
        await render(<Mounted sheet={sheet} />, { wrapper });
        await fireEvent.changeText(await screen.findByTestId('connector-setup-client_id'), 'my-client-id');
        await fireEvent.changeText(screen.getByTestId('connector-setup-client_secret'), 'my-secret');
        await nav.blur();
        await reopen();
        expect((await screen.findByTestId('connector-setup-client_id')).props.value).toBe('my-client-id');
        expect(screen.getByTestId('connector-setup-client_secret').props.value).toBe('');
        expect(JSON.stringify([...(['client_id', 'client_secret'].map((k) => sheetDrafts.get(`connector-setup:google:oauthClient:${k}`)))])).not.toContain('my-secret');
    });

    it('an MCP key is empty after a blur', async () => {
        const connector = {
            id: 'mcp-slack',
            display_name: 'Slack',
            type: 'mcp_server',
            configured: false,
            mcp_env_keys: ['SLACK_MCP_XOXB_TOKEN'],
            config_fields: [{ key: 'SLACK_MCP_XOXB_TOKEN', label: 'Slack bot token', kind: 'secret', required: true, placeholder: '', help_md: '' }],
        } as unknown as ConnectorRow;
        const sheet = (close: () => void) => <ConnectorSetupSheet connector={connector} form="mcp" onClose={close} onSaved={() => {}} />;
        await render(<Mounted sheet={sheet} />, { wrapper });
        await fireEvent.changeText(await screen.findByTestId('connector-setup-SLACK_MCP_XOXB_TOKEN'), 'xoxb-secret');
        await nav.blur();
        await reopen();
        expect((await screen.findByTestId('connector-setup-SLACK_MCP_XOXB_TOKEN')).props.value).toBe('');
    });
});
