// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserToolbar } from '../BrowserToolbar';
import { PaneStatusLine, clearPaneFailure } from '../paneFailure';
import { DevServersMenu } from '../DevServersMenu';
import { SignedInSitesMenu } from '../SignedInSitesMenu';
import { PageDialogBar } from '../PageDialogBar';
import type { DevServerState, GaiaBrowserPaneAPI, PaneState, TabId, TabState } from '../../../../services/browser-pane/contract';

const TAB = 'tab-1' as TabId;

function tab(over: Partial<TabState> = {}): TabState {
    return {
        id: TAB, url: 'https://example.com/', title: 'Example', loading: false, canGoBack: true, canGoForward: false,
        devToolsOpen: false, notice: null, openedBy: null, agentBusy: false, agentActing: false, control: 'shared',
        pauseReason: null, viewport: null, dialog: null, ...over,
    };
}

const pane = (t: TabState): PaneState => ({ chat: 'c', visible: true, occluded: false, tabs: [t], activeTabId: t.id, recent: [], picking: false, devServers: [] });

function api(over: Record<string, unknown> = {}): GaiaBrowserPaneAPI {
    const ok = () => vi.fn(() => Promise.resolve());
    return {
        onState: vi.fn(() => () => {}), openTab: vi.fn(() => Promise.resolve(TAB)), closeTab: ok(), selectTab: ok(), navigate: ok(),
        history: ok(), toggleDevTools: ok(), clearBrowsingData: ok(), listSignedInSites: vi.fn(() => Promise.resolve([])),
        signOutSite: vi.fn(() => Promise.resolve([])), onSignedInSitesChanged: vi.fn(() => () => {}), openExternal: ok(),
        setControl: ok(), setViewport: ok(), togglePicking: ok(), stopDevServer: ok(), answerDialog: ok(), ...over,
    } as unknown as GaiaBrowserPaneAPI;
}

function toolbar(a: GaiaBrowserPaneAPI, t = tab()) {
    render(
        <>
            <BrowserToolbar pane={pane(t)} api={a} onClosePane={() => {}} addressRef={createRef()} />
            <PaneStatusLine />
        </>,
    );
}

afterEach(() => { act(() => clearPaneFailure()); cleanup(); });

describe('browser pane failures are shown, not only logged', () => {
    it('a toolbar call that fails says why in one line, with the raw error under Details', async () => {
        toolbar(api({ history: vi.fn(() => Promise.reject(new Error('webContents went away'))) }));
        await userEvent.click(screen.getByRole('button', { name: 'Back' }));
        const line = await screen.findByRole('alert');
        expect(line).toHaveTextContent("Couldn't do that in the browser. Try again, or reload the page.");
        expect(line.querySelector('details')).toHaveTextContent('webContents went away');
        expect(line.querySelector('summary')).toHaveTextContent('Technical details');
    });

    it('a closed tab gets its own sentence, and the next success clears the line', async () => {
        const history = vi.fn().mockRejectedValueOnce(new Error('No browser pane tab "tab-1"; it may have been closed.')).mockResolvedValue(undefined);
        toolbar(api({ history }));
        await userEvent.click(screen.getByRole('button', { name: 'Back' }));
        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't do that: this tab has closed. Open a new tab to keep going.");
        await userEvent.click(screen.getByRole('button', { name: 'Back' }));
        await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('Open in system browser that fails offers to copy the address', async () => {
        const writeText = vi.fn(() => Promise.resolve());
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        toolbar(api({ openExternal: vi.fn(() => Promise.reject(new Error('no handler'))) }));
        await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
        await userEvent.click(screen.getByRole('button', { name: /Open in system browser/ }));
        const line = await screen.findByRole('alert');
        expect(line).toHaveTextContent("Couldn't open the page in your browser. Copy the address and open it yourself.");
        await userEvent.click(within(line).getByRole('button', { name: 'Copy address' }));
        expect(writeText).toHaveBeenCalledWith('https://example.com/');
    });

    it('Clear browsing data that fails says to close the pane and try again', async () => {
        toolbar(api({ clearBrowsingData: vi.fn(() => Promise.reject(new Error('busy'))) }));
        await userEvent.click(screen.getByRole('button', { name: 'More browser actions' }));
        await userEvent.click(screen.getByRole('button', { name: /Clear browsing data/ }));
        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't clear the browsing data. Close the browser pane and try again.");
    });

    it('the dev servers menu stays open and says the server could not be opened', async () => {
        const server = {
            key: 'k', name: 'web', argv: ['npm', 'run', 'dev'], cwd: '/p', port: 5173, env: {}, url: 'http://localhost:5173/',
            status: 'ready', chats: [], error: null,
        } as unknown as DevServerState;
        render(<DevServersMenu api={api({ openTab: vi.fn(() => Promise.reject(new Error('refused'))) })} servers={[server]} />);
        await userEvent.click(screen.getByRole('button', { name: 'Dev servers' }));
        await userEvent.click(screen.getByRole('button', { name: /Open in pane/ }));
        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open that dev server. Check that it's still running.");
        expect(screen.getByRole('group', { name: /web/ })).toBeInTheDocument();
    });

    it('the signed-in sites menu says a sign-out did not go through', async () => {
        const sites = [{ site: 'example.com', url: 'https://example.com/' }];
        render(<SignedInSitesMenu api={api({ listSignedInSites: vi.fn(() => Promise.resolve(sites)), signOutSite: vi.fn(() => Promise.reject(new Error('locked'))) })} activeUrl={null} />);
        await userEvent.click(screen.getByRole('button', { name: 'Signed-in sites' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
        await userEvent.click(screen.getByRole('button', { name: 'Confirm sign out of example.com' }));
        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't change that site's sign-in. Try again in a moment.");
    });

    it('a page box that does not take the answer shows busy, then a line with Reload', async () => {
        let fail: (e: Error) => void = () => {};
        const answerDialog = vi.fn(() => new Promise<void>((_, reject) => { fail = reject; }));
        const history = vi.fn(() => Promise.resolve());
        const dialog = { type: 'confirm', message: 'Save?', defaultText: '', url: 'http://x.test/', openedBy: 'page' } as TabState['dialog'];
        render(<PageDialogBar tab={tab({ dialog })} api={api({ answerDialog, history })} />);
        await userEvent.click(screen.getByRole('button', { name: 'OK' }));
        expect(screen.getByRole('button', { name: 'OK' })).toHaveAttribute('aria-busy', 'true');
        expect(screen.getByRole('button', { name: 'OK' })).toBeDisabled();
        await act(async () => { fail(new Error('gone')); });
        const line = await screen.findByRole('alert', { name: '' });
        expect(line).toHaveTextContent("The page didn't take your answer. Reload the page to continue.");
        await userEvent.click(within(line).getByRole('button', { name: 'Reload' }));
        expect(history).toHaveBeenCalledWith(TAB, 'reload');
        expect(screen.getByRole('button', { name: 'OK' })).toBeEnabled();
    });
});
