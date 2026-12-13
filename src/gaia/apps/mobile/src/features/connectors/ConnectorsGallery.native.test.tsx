// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { BROWSER_SIGN_IN_HANDOFF_MS } from '@/api/constants';
import { useConnectionStore } from '@/state/connection';

import { ConnectorsGallery, type ConnectorScene } from './ConnectorsGallery';

// The real provider waits on font files the test environment doesn't have.
jest.mock('@/ui', () => {
    const actual = jest.requireActual('@/ui');
    const { createElement } = jest.requireActual('react');
    return { ...actual, UIProvider: ({ children }: { children: unknown }) => createElement(actual.ThemeProvider, null, createElement(actual.SheetScope, null, children)) };
});
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const mount = (state: ConnectorScene) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <ConnectorsGallery state={state} />
        </SafeAreaProvider>,
    );

describeNative('/dev/connectors scenes', () => {
    afterEach(() => useConnectionStore.setState({ connection: null }));
    // An unmounted scene's sign-in ends after its handoff wait; let that timer run out before the worker exits.
    afterAll(() => new Promise((resolve) => setTimeout(resolve, BROWSER_SIGN_IN_HANDOFF_MS + 100)));

    it("googleReady shows Google's Connect without touching the app's connection", async () => {
        await mount('googleReady');
        expect(await screen.findByTestId('connector-connect-google')).toBeTruthy();
        // A connection set from a scene sends the web gallery to the home screen.
        expect(useConnectionStore.getState().connection).toBeNull();
    });

    it.each([
        ['googleBrowser', 'browser-sign-in-block', /Finish signing in to Google in the browser/],
        ['googleDenied', 'browser-sign-in-failed', /Google/],
        ['googleTimeout', 'browser-sign-in-failed', /./],
        ['googleFailed', 'browser-sign-in-failed', /couldn't finish this on the PC/i],
    ] as [ConnectorScene, string, RegExp][])('%s opens on its own state, with no tap', async (state, testID, text) => {
        await mount(state);
        expect(await screen.findByTestId(testID)).toBeTruthy();
        expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    });

    it('codeFailed opens on the failed device sign-in, with no tap', async () => {
        await mount('codeFailed');
        expect((await screen.findAllByText(/Sign-in failed|failed/i)).length).toBeGreaterThan(0);
        expect(screen.queryByTestId('device-code-block')).toBeNull();
    });

    it('many shows the search field', async () => {
        await mount('many');
        expect(await screen.findByLabelText('Search connectors')).toBeTruthy();
    });

    it('groups: the Custom agent servers header opens its tile', async () => {
        await mount('groups');
        expect(screen.queryByText('filesystem')).toBeNull();
        await fireEvent.press(await screen.findByTestId('connectors-group-agentServers'));
        expect(await screen.findByText('filesystem')).toBeTruthy();
    });

    it('oauthConnected shows the account address on the connected OAuth tile', async () => {
        await mount('oauthConnected');
        const account = await screen.findByLabelText('someone.with.a.long.address@example.com');
        expect(account).toBeTruthy();
        expect(account.props.ellipsizeMode).toBe('middle');
        expect(screen.getByText('Google')).not.toBe(account);
        expect(screen.queryByText(/\(someone/)).toBeNull();
    });

    it('oauthConnected: the tile header reads name, kind, status and the full address; actions stay a button', async () => {
        await mount('oauthConnected');
        expect(await screen.findByLabelText('Google, OAuth, Connected, someone.with.a.long.address@example.com')).toBeTruthy();
        expect(screen.getByLabelText('Connector actions')).toBeTruthy();
    });

    it('a tile without an account reads without one', async () => {
        await mount('code');
        const tile = await screen.findByLabelText(/^Microsoft Personal(,|$)/);
        expect(tile.props.accessibilityLabel).not.toMatch(/@/);
    });

    it('personalize shows the after-connect offer', async () => {
        await mount('personalize');
        expect(await screen.findByText(/^Want GAIA to read your recent activity in Gmail/)).toBeTruthy();
        expect(screen.getByText('Personalize GAIA')).toBeTruthy();
    });

    it('personalizeTile shows the plain per-tile offer', async () => {
        await mount('personalizeTile');
        expect(await screen.findByText(/^Optional: let GAIA read/)).toBeTruthy();
    });

    it('personalizeFailed says it could not start, with the PC reason on its own line', async () => {
        await mount('personalizeFailed');
        await fireEvent.press(await screen.findByTestId('personalize-linear'));
        expect(await screen.findByText("Couldn't start personalization.")).toBeTruthy();
        expect(screen.getByText('The keyring is locked.')).toBeTruthy();
    });

    it('personalizeMcp shows the Personalize button and the connector name, no PC-only line', async () => {
        await mount('personalizeMcp');
        expect(await screen.findByTestId('personalize-linear')).toBeTruthy();
        expect(screen.getAllByText(/Linear/).length).toBeGreaterThan(0);
        expect(screen.queryByTestId('personalize-pc-only-linear')).toBeNull();
    });

    it.each([
        ['keyStoreLocked', 'connectors-key-store-locked'],
        ['keyStoreWaiting', 'connectors-key-store-waiting'],
        ['keyStoreHeldBack', 'connectors-key-store-locked'],
    ] as const)('%s shows one key-store notice and the held-back line', async (state, notice) => {
        await mount(state);
        expect(await screen.findAllByTestId(notice)).toHaveLength(1);
        expect(screen.getByTestId('connector-held-back-microsoft')).toBeTruthy();
    });

    it.each([
        ['disconnected', /This provider has no API to revoke access remotely/],
        ['revoked', /didn't confirm it removed GAIA's access/],
    ] as const)('%s shows its notice after Disconnect is confirmed', async (state, text) => {
        await mount(state);
        await fireEvent.press((await screen.findAllByText('Disconnect'))[0]!);
        const confirm = await screen.findAllByText('Disconnect');
        await fireEvent.press(confirm[confirm.length - 1]!);
        expect(await screen.findByText(text)).toBeTruthy();
    });
});
