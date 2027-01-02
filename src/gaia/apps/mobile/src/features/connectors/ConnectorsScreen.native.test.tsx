// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { BackHandler, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { GaiaApiError } from '@/api/errors';
import { createFakeClient, type FakeClientData } from '@/api/fake';
import type { ConnectorRow, DisconnectOutcome } from '@/api/client.types';
import { GaiaClientProvider } from '@/data';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { ConnectorsGallery, type ConnectorScene } from './ConnectorsGallery';
import { ConnectorsScreen } from './ConnectorsScreen';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const slack = {
    id: 'slack',
    display_name: 'Slack',
    type: 'mcp_server',
    description: 'Read channels.',
    configured: true,
    configurable: true,
    enabled: true,
    account_id: null,
    activations: {},
} as unknown as ConnectorRow;

function setup(connectors: ConnectorRow[], disconnectOutcome?: DisconnectOutcome, deviceSignIn?: FakeClientData['deviceSignIn']) {
    const data: FakeClientData = { connectors, disconnectOutcome, deviceSignIn };
    const client = createFakeClient(data);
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
    return { client, data, queryClient, wrap };
}

const microsoft = {
    id: 'microsoft',
    display_name: 'Microsoft',
    type: 'oauth_pkce',
    description: 'Mail and calendar.',
    configured: false,
    configurable: true,
    supports_device_code: true,
    oauth_setup_fields: [],
    account_id: null,
    activations: {},
} as unknown as ConnectorRow;

describeNative('ConnectorsScreen OAuth account', () => {
    it('signs in with a code from the phone until the PC reports the account, and sends Connect to the PC', async () => {
        const code = { user_code: 'ABCD-EFGH', verification_uri: 'https://microsoft.com/devicelogin', expires_in: 900, interval: 1, message: '' };
        const { data, queryClient, wrap } = setup([microsoft], undefined, code);
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Microsoft(,|$)/));
        fireEvent.press(await screen.findByText('Connect'));
        expect(await screen.findByText(/Connect this on your PC/)).toBeTruthy();

        fireEvent.press(await screen.findByText('Sign in with a code'));
        expect(await screen.findByText(/ABCD-EFGH/)).toBeTruthy();
        expect(screen.getByLabelText('Open sign-in page')).toBeTruthy();
        expect(screen.getByText('Waiting for sign-in…')).toBeTruthy();

        data.connectors = [{ ...microsoft, configured: true, account_id: 'me@example.com' } as ConnectorRow];
        expect(await screen.findByText(/me@example.com/, {}, { timeout: 3000 })).toBeTruthy();
        expect(screen.queryByText(/ABCD-EFGH/)).toBeNull();
        queryClient.clear();
    });

    it('says when the provider did not confirm removing access after a disconnect', async () => {
        const connected = { ...microsoft, configured: true, account_id: 'me@example.com' } as ConnectorRow;
        const { queryClient, wrap } = setup([connected], { revoke_supported: true, revoked_remotely: false, revoke_error: 'timeout', revoke_attempted: true });
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Microsoft(,|$)/));
        fireEvent.press(await screen.findByLabelText('Disconnect'));
        await screen.findByText(/^Disconnect .*Microsoft/);
        fireEvent.press((await screen.findAllByLabelText('Disconnect')).at(-1)!);
        expect(await screen.findByText(/removed GAIA's access \(timeout\)/)).toBeTruthy();
        queryClient.clear();
    });

    it('says nothing was stored when the PC held no sign-in to remove', async () => {
        const connected = { ...microsoft, configured: true, account_id: 'me@example.com' } as ConnectorRow;
        const { queryClient, wrap } = setup([connected], { revoke_supported: true, revoked_remotely: false, nothing_stored: true });
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Microsoft(,|$)/));
        fireEvent.press(await screen.findByLabelText('Disconnect'));
        await screen.findByText(/^Disconnect .*Microsoft/);
        fireEvent.press((await screen.findAllByLabelText('Disconnect')).at(-1)!);
        expect(await screen.findByText(/Nothing was stored for this connector/)).toBeTruthy();
        expect(screen.queryByText(/didn't confirm it removed GAIA's access/)).toBeNull();
        queryClient.clear();
    });
});

describeNative('ConnectorsScreen MCP server', () => {
    it('pauses a server from the phone, and turns it back on', async () => {
        const { client, queryClient, wrap } = setup([slack]);
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Slack(,|$)/));
        fireEvent.press(await screen.findByLabelText('Disable this MCP server'));
        await waitFor(async () => expect(((await client.listConnectors()).connectors[0] as ConnectorRow).enabled).toBe(false));

        fireEvent.press(await screen.findByText('Enable this MCP server'));
        await waitFor(async () => expect(((await client.listConnectors()).connectors[0] as ConnectorRow).enabled).toBe(true));
        expect(screen.queryByText(/^Do this on your PC\./)).toBeNull();
        queryClient.clear();
    });

    it('asks before Disconnect deletes the saved credentials', async () => {
        const { client, queryClient, wrap } = setup([slack]);
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Slack(,|$)/));
        fireEvent.press(await screen.findByTestId('connector-disconnect-slack'));
        expect(await screen.findByText(/^Disconnect .*Slack.*\?/)).toBeTruthy();
        expect(screen.getByTestId('connector-disconnect-confirm')).toBeTruthy();
        expect(((await client.listConnectors()).connectors[0] as ConnectorRow).configured).toBe(true);

        fireEvent.press((await screen.findAllByLabelText('Disconnect')).at(-1)!);
        await waitFor(async () => expect(((await client.listConnectors()).connectors[0] as ConnectorRow).configured).toBe(false));
        queryClient.clear();
    });
});

describeNative('ConnectorsScreen Check on a server whose saved settings changed', () => {
    const server = (over: Record<string, unknown>) =>
        ({
            id: 'mcp-brave-search',
            display_name: 'Brave Search',
            type: 'mcp_server',
            description: 'Web search.',
            configured: true,
            configurable: true,
            enabled: true,
            account_id: null,
            mcp_env_keys: ['BRAVE_API_KEY'],
            activations: {},
            ...over,
        }) as unknown as ConnectorRow;

    it.each([
        ['with keys', {}, /choose Edit setup, enter your credentials again and choose Save/],
        ['with a key GAIA made', { can_generate: true }, /GAIA may have the only copy\. If you saved a copy, choose Edit setup.*open About in Settings and choose Contact support/],
        ['with no keys', { mcp_env_keys: [] }, /Back up any custom settings on your PC\. Then choose Disconnect, then Connect\./],
    ])('%s: says the check was skipped and what to do, and not that it is broken', async (_name, over, advice) => {
        const { client, queryClient, wrap } = setup([server(over)]);
        client.testConnector = async () => ({ ok: false, reason: 'settings_changed', detail: 'Chat uses the command saved in mcp_servers.json.' });
        await render(<ConnectorsScreen />, { wrapper: wrap });
        await fireEvent.press(await screen.findByLabelText(/^Brave Search(,|$)/));
        await fireEvent.press(await screen.findByTestId('connector-check-mcp-brave-search'));
        expect(await screen.findByText('GAIA skipped the check for Brave Search. Its saved settings differ from the catalog.')).toBeTruthy();
        expect(screen.getByText(advice)).toBeTruthy();
        expect(screen.queryByText('Not working')).toBeNull();
        // The advice comes before the buttons it warns about.
        const drawn = JSON.stringify(screen.toJSON());
        expect(drawn.indexOf('connector-check-status-mcp-brave-search')).toBeLessThan(drawn.indexOf('"connector-check-mcp-brave-search"'));
        queryClient.clear();
    });
});

describeNative('ConnectorsScreen disconnect warning', () => {
    const cloudish = { ...slack, id: 'mcp-cloudish', display_name: 'Cloudish', mcp_env_keys: ['CLOUDISH_API_KEY'], can_generate: true, configured: true } as ConnectorRow;
    const stillThere = async (client: ReturnType<typeof createFakeClient>) => ((await client.listConnectors()).connectors[0] as ConnectorRow).configured;

    it.each([
        ['the tile button', async () => fireEvent.press(await screen.findByTestId('connector-disconnect-mcp-cloudish'))],
        [
            'the server menu',
            async () => {
                fireEvent.press(await screen.findByTestId('connector-actions-mcp-cloudish'));
                await screen.findByLabelText('Disable');
                fireEvent.press(screen.getAllByLabelText('Disconnect').at(-1)!);
            },
        ],
    ])('warns about a generated key from %s, and keeps it until confirmed', async (_from, open) => {
        const { client, queryClient, wrap } = setup([cloudish]);
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Cloudish(,|$)/));
        await open();
        expect(await screen.findByText('Are you sure your API key is saved?')).toBeTruthy();
        expect(screen.getByText(/deletes the key from your PC, and it can't be shown again/)).toBeTruthy();
        expect(await stillThere(client)).toBe(true);

        fireEvent.press(screen.getByTestId('connector-disconnect-confirm'));
        await waitFor(async () => expect(await stillThere(client)).toBe(false));
        queryClient.clear();
    });
});

describeNative('ConnectorsGallery list states', () => {
    const scene = async (state: ConnectorScene) => {
        const { queryClient, wrap } = setup([]);
        await render(<ConnectorsGallery state={state} />, { wrapper: ({ children }: { children: ReactNode }) => wrap({ children }) });
        return queryClient;
    };

    it.each([
        ['loading', 'Connect accounts, tools and services so GAIA can use them on your behalf. Choose what GAIA may do with each one.'],
        ['none', 'No connectors yet'],
        ['error', /connectors service is not running/],
        ['groups', 'Unavailable'],
        ['code', 'Sign in with a code'],
        ['mcpConfigure', 'Create the Slack app'],
        ['oauthSetup', 'Create a Google Cloud project'],
    ] as const)('%s shows its key text', async (state, text) => {
        await scene(state);
        expect(await screen.findByText(text)).toBeTruthy();
    });

    it('menu opens the actions sheet from the tile trigger', async () => {
        await scene('menu');
        fireEvent.press(await screen.findByTestId('connector-actions-linear'));
        expect(await screen.findByLabelText('Disable')).toBeTruthy();
    });

    it('groups lists the folded groups', async () => {
        await scene('groups');
        for (const title of ['Connected', 'Accounts', 'Tools and services', 'Custom agent servers']) expect((await screen.findAllByText(title)).length).toBeGreaterThan(0);
    });

    it('codeFailed ends the sign-in with the failure text', async () => {
        await scene('codeFailed');
        fireEvent.press(await screen.findByTestId('device-sign-in-microsoft'));
        expect(await screen.findByText('Device sign-in failed.')).toBeTruthy();
    });

    it('code Cancel drops the code and offers the button again', async () => {
        await scene('code');
        fireEvent.press(await screen.findByTestId('device-sign-in-microsoft'));
        fireEvent.press(await screen.findByTestId('device-code-cancel'));
        expect(await screen.findByTestId('device-sign-in-microsoft')).toBeTruthy();
        expect(screen.queryByTestId('device-code-block')).toBeNull();
    });
});

describeNative('ConnectorsScreen server text', () => {
    const SENTENCE = "Something went wrong on your PC.";
    const gaia = { id: 'gaia', name: 'GAIA', namespaced_agent_id: 'gaia', description: '', source: 'builtin', conversation_starters: [], models: [], consumes_mcp_servers: true };
    const expectSplit = async (reason: string) => {
        expect((await screen.findByText(SENTENCE)).props.children).not.toContain(reason);
        const detail = await screen.findByText(reason);
        expect(StyleSheet.flatten(detail.props.style)).toMatchObject({ writingDirection: 'ltr' });
    };
    const open = async (prepare: (client: ReturnType<typeof setup>['client']) => void, withAgent = true) => {
        const { client, data, queryClient, wrap } = setup([slack]);
        if (withAgent) data.agents = [gaia as never];
        prepare(client);
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Slack(,|$)/));
        return queryClient;
    };

    it('a failed pause keeps the PC reason off the sentence', async () => {
        await open((client) => {
            client.disableConnector = () => Promise.reject(new GaiaApiError(500, 'mcp process crashed'));
        }, false);
        fireEvent.press(await screen.findByLabelText('Disable this MCP server'));
        await expectSplit('mcp process crashed');
    });

    it('turning a paused server back on calls the PC, and a failure keeps its reason off the sentence', async () => {
        const { client, wrap } = setup([{ ...slack, enabled: false } as ConnectorRow]);
        const enable = jest.fn(() => Promise.reject(new GaiaApiError(500, 'mcp process crashed')));
        client.enableConnector = enable;
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Slack(,|$)/));
        fireEvent.press(await screen.findByText('Enable this MCP server'));
        await expectSplit('mcp process crashed');
        expect(enable).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(/Your PC turns servers back on/)).toBeNull();
    });

    it('a failed access load keeps the PC reason off the sentence', async () => {
        await open((client) => {
            client.listConnectorGrants = () => Promise.reject(new GaiaApiError(500, 'grant store locked'));
        });
        await expectSplit('grant store locked');
    });

    it('a failed access change keeps the PC reason off the sentence', async () => {
        await open((client) => {
            client.deactivateConnectorAgent = () => Promise.reject(new GaiaApiError(500, 'activation write failed'));
            client.listConnectorActivations = () => Promise.resolve({ activations: { gaia: true } });
        });
        fireEvent.press(await screen.findByRole('switch'));
        await expectSplit('activation write failed');
    });

    it('a failed sign-in start keeps the PC reason off the sentence', async () => {
        const { client, wrap } = setup([microsoft], undefined, { user_code: 'ABCD-EFGH', verification_uri: 'https://microsoft.com/devicelogin', expires_in: 900, interval: 1, message: '' });
        client.startConnectorDeviceSignIn = () => Promise.reject(new GaiaApiError(500, 'provider unreachable'));
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Microsoft(,|$)/));
        fireEvent.press(await screen.findByText('Sign in with a code'));
        await expectSplit('provider unreachable');
    });
});

describeNative('ConnectorsScreen after-connect Personalize offer', () => {
    it('offers Personalize once the PC reports the connect, and drops the offer when the pass starts', async () => {
        const code = { user_code: 'ABCD-EFGH', verification_uri: 'https://microsoft.com/devicelogin', expires_in: 900, interval: 1, message: '' };
        const { data, queryClient, wrap } = setup([microsoft], undefined, code);
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Microsoft(,|$)/));
        fireEvent.press(await screen.findByText('Sign in with a code'));
        await screen.findByText(/ABCD-EFGH/);
        expect(screen.queryByText('Personalize GAIA')).toBeNull();

        data.connectors = [{ ...microsoft, configured: true, account_id: 'me@example.com' } as ConnectorRow];
        expect(await screen.findByText(/^Want GAIA to read your last two weeks of Outlook mail/, {}, { timeout: 3000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Personalize GAIA'));
        expect(await screen.findByText(/^Optional: let GAIA read/)).toBeTruthy();
        queryClient.clear();
    });

    it('says it could not start, with the PC reason on its own line, and keeps the offer', async () => {
        const { client, data, queryClient, wrap } = setup([slack]);
        data.agents = [{ id: 'gaia', name: 'GAIA', namespaced_agent_id: 'gaia', description: '', source: 'builtin', conversation_starters: [], models: [] }] as never;
        client.activateConnectorAgent = () => Promise.reject(new GaiaApiError(500, 'keyring locked'));
        await render(<ConnectorsScreen initialExpanded="slack" initialJustConnected="slack" />, { wrapper: wrap });
        fireEvent.press(await screen.findByText('Personalize GAIA'));
        expect(await screen.findByText("Couldn't start personalization.")).toBeTruthy();
        expect(screen.getByText('keyring locked')).toBeTruthy();
        expect(screen.getByText(/^Want GAIA to read/)).toBeTruthy();
        queryClient.clear();
    });
});

describeNative('ConnectorsScreen setup from the phone', () => {
    afterEach(() => act(() => sheetStore.reset()));

    /** Records what each configure call sent, then lets the fake PC apply it. */
    function recordConfigure(client: ReturnType<typeof setup>['client']) {
        const sent: [string, Record<string, string | boolean>][] = [];
        const apply = client.configureConnector;
        client.configureConnector = (id, config, options) => {
            sent.push([id, { ...config }]);
            return apply(id, config, options);
        };
        return sent;
    }

    const slackSetup = {
        ...slack,
        id: 'mcp-slack',
        configured: false,
        mcp_env_keys: ['SLACK_MCP_XOXB_TOKEN'],
        config_fields: [{ key: 'SLACK_MCP_XOXB_TOKEN', label: 'Slack bot token', kind: 'secret', required: true, placeholder: 'xoxb-…', help_md: '', prefix: 'xoxb-' }],
    } as unknown as ConnectorRow;

    async function openSlackSheet(wrap: ReturnType<typeof setup>['wrap']) {
        await render(<ConnectorsScreen />, { wrapper: wrap });
        await fireEvent.press(await screen.findByTestId('connectors-group-servers'));
        await fireEvent.press(await screen.findByLabelText(/^Slack(,|$)/));
        await fireEvent.press(await screen.findByTestId('connector-connect-mcp-slack'));
        await fireEvent.changeText(await screen.findByTestId('connector-setup-SLACK_MCP_XOXB_TOKEN'), 'xoxb-test-token');
    }

    it('Android back closes the sheet and drops the typed key without sending it', async () => {
        let backHandlers: (() => boolean)[] = [];
        jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
            backHandlers.push(handler as () => boolean);
            return { remove: () => (backHandlers = backHandlers.filter((h) => h !== handler)) };
        });
        const { client, queryClient, wrap } = setup([slackSetup]);
        const sent = recordConfigure(client);
        await openSlackSheet(wrap);
        let handled = false;
        await act(async () => {
            handled = [...backHandlers].reverse().some((handler) => handler());
        });
        expect(handled).toBe(true);
        await waitFor(() => expect(screen.queryByDisplayValue('xoxb-test-token')).toBeNull());
        expect(sent).toEqual([]);
        jest.restoreAllMocks();
        queryClient.clear();
    });

    it("says to do it on the PC when the PC refuses this phone's setup", async () => {
        const { client, queryClient, wrap } = setup([slackSetup]);
        client.configureConnector = () => Promise.reject(new GaiaApiError(403, 'Sign in to Slack on the PC running GAIA.'));
        await openSlackSheet(wrap);
        await fireEvent.press(screen.getByTestId('connector-setup-save'));
        expect(await screen.findByTestId('connector-setup-pc-only')).toBeTruthy();
        expect(screen.getByText('Change this on the PC running GAIA.')).toBeTruthy();
        queryClient.clear();
    });

    it('Save with no key typed marks the key field and sends nothing', async () => {
        const { client, queryClient, wrap } = setup([slackSetup]);
        const sent = recordConfigure(client);
        await render(<ConnectorsScreen />, { wrapper: wrap });
        await fireEvent.press(await screen.findByTestId('connectors-group-servers'));
        await fireEvent.press(await screen.findByLabelText(/^Slack(,|$)/));
        await fireEvent.press(await screen.findByTestId('connector-connect-mcp-slack'));
        await fireEvent.press(await screen.findByTestId('connector-setup-save'));
        expect(await screen.findByText(/Paste the key or token for/)).toBeTruthy();
        expect(sent).toEqual([]);
        await fireEvent.changeText(screen.getByTestId('connector-setup-SLACK_MCP_XOXB_TOKEN'), 'xoxb-test-token');
        await waitFor(() => expect(screen.queryByText(/Paste the key or token for/)).toBeNull());
        queryClient.clear();
    });

    it('tells a tap on Generate a new key to do it on the PC, and never calls generate', async () => {
        const { client, queryClient, wrap } = setup([{ ...slackSetup, can_generate: true } as ConnectorRow]);
        const generate = jest.fn();
        (client as unknown as Record<string, unknown>).generateConnectorCredential = generate;
        await render(<ConnectorsScreen />, { wrapper: wrap });
        await fireEvent.press(await screen.findByTestId('connectors-group-servers'));
        await fireEvent.press(await screen.findByLabelText(/^Slack(,|$)/));
        await fireEvent.press(await screen.findByTestId('connector-generate-mcp-slack'));
        expect(await screen.findByText(/Do this on your PC/)).toBeTruthy();
        expect(generate).not.toHaveBeenCalled();
        queryClient.clear();
    });

    it("sends a server's key to the PC, clears it from the sheet, and checks the server", async () => {
        const { client, queryClient, wrap } = setup([slackSetup]);
        const sent = recordConfigure(client);
        await openSlackSheet(wrap);
        await fireEvent.press(screen.getByTestId('connector-setup-save'));

        expect(await screen.findByText('Slack started without errors.')).toBeTruthy();
        expect(sent).toEqual([['mcp-slack', { SLACK_MCP_XOXB_TOKEN: 'xoxb-test-token' }]]);
        expect(screen.queryByDisplayValue('xoxb-test-token')).toBeNull();

        await fireEvent.press(await screen.findByTestId('connector-edit-mcp-slack'));
        const field = await screen.findByTestId('connector-setup-SLACK_MCP_XOXB_TOKEN');
        expect(field.props).toMatchObject({ value: '', placeholder: '••••••••', secureTextEntry: true, autoComplete: 'off', autoCorrect: false });
        queryClient.clear();
    });

    it('saves an OAuth client and afterwards shows only its ID, never the secret', async () => {
        const fields = [
            { key: 'client_id', label: 'OAuth Client ID', kind: 'text', required: true, placeholder: '', help_md: '' },
            { key: 'client_secret', label: 'OAuth Client Secret', kind: 'secret', required: true, placeholder: '', help_md: '' },
        ];
        const google = {
            ...microsoft,
            id: 'google',
            display_name: 'Google',
            configured: true,
            account_id: 'me@example.com',
            supports_device_code: false,
            oauth_setup_fields: fields,
            oauth_client: { source: null, client_id: null, has_secret: false },
        } as unknown as ConnectorRow;
        const { client, queryClient, wrap } = setup([google]);
        const sent = recordConfigure(client);
        await render(<ConnectorsScreen />, { wrapper: wrap });
        await fireEvent.press(await screen.findByLabelText(/^Google(,|$)/));
        await fireEvent.press(await screen.findByTestId('connector-client-google'));
        expect(await screen.findByText(/saved encrypted in your PC’s keyring/)).toBeTruthy();
        const clientId = screen.getByTestId('connector-setup-client_id').props;
        expect(clientId).toMatchObject({ autoCorrect: false, autoCapitalize: 'none' });
        expect(clientId.secureTextEntry).toBeFalsy();
        await fireEvent.changeText(await screen.findByTestId('connector-setup-client_id'), 'test-client-id');
        await fireEvent.changeText(screen.getByTestId('connector-setup-client_secret'), 'test-client-secret');
        await fireEvent.press(screen.getByTestId('connector-setup-save'));

        expect(await screen.findByText('Saved')).toBeTruthy();
        expect(sent).toEqual([['google', { client_id: 'test-client-id', client_secret: 'test-client-secret', save_only: true }]]);
        // The id is its own literal line under the label; the row reads both.
        expect((await screen.findAllByLabelText('Saved client: test-client-id')).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/test-client-id/).length).toBeGreaterThan(0);
        expect(screen.queryByText(/test-client-secret/)).toBeNull();
        expect(screen.queryByDisplayValue('test-client-secret')).toBeNull();
        expect(screen.getByTestId('connector-setup-client_secret').props.placeholder).toBe('••••••••');
        queryClient.clear();
    });
});

describeNative('a connector action on its way', () => {
    it('shows Disconnect and the menu busy until the PC answers', async () => {
        const { client, wrap } = setup([slack]);
        jest.spyOn(client, 'disableConnector').mockReturnValue(new Promise(() => undefined));
        await render(<ConnectorsScreen />, { wrapper: wrap });
        fireEvent.press(await screen.findByLabelText(/^Slack(,|$)/));
        fireEvent.press(await screen.findByTestId('connector-actions-slack'));
        fireEvent.press(await screen.findByText('Disable'));
        await waitFor(() => expect(screen.getByTestId('connector-actions-slack').props.accessibilityState.busy).toBe(true));
    });
});
