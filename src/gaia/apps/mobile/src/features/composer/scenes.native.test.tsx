// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { COMPARE_STATES } from '@/features/chat/compare/CompareGallery';
import { translator } from '@/i18n/useT';
import { sheetStore } from '@/ui/overlays/sheetStore';

// Required inside the tests: the web project can't load the new-chat backdrop's SVG.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const composerRoute = () => require('@/app/dev/composer').default as () => React.JSX.Element;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const messagesRoute = () => require('@/app/dev/messages').default as () => React.JSX.Element;

jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
let mockState: string | undefined;
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    Redirect: () => null,
    useLocalSearchParams: () => ({ state: mockState }),
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
    useNavigation: () => ({ openDrawer: jest.fn() }),
    usePathname: () => '/dev/composer',
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const opts = { includeHiddenElements: true };

const mount = (Route: () => React.JSX.Element) =>
    render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <Route />
        </SafeAreaProvider>,
    );

describeNative('composer and retry scenes', () => {
    // Cold-loading the route graph on the first test outlasts its 5 s limit under load.
    beforeAll(() => {
        composerRoute();
        messagesRoute();
    }, 60000);
    beforeEach(() => sheetStore.reset());

    it('private-memoryOff says why Private is off when it is tapped', async () => {
        mockState = 'private-memoryOff';
        await mount(composerRoute());
        if (!screen.queryByTestId('composer-menu-private', opts)) await fireEvent.press(screen.getByTestId('composer-attach', opts));
        await fireEvent.press(await screen.findByTestId('composer-menu-private', opts));
        expect(screen.getByText(/Remember across chats is off in Settings/, opts)).toBeTruthy();
    });

    it('attachPaste opens the attach menu with Paste image', async () => {
        mockState = 'attachPaste';
        await mount(composerRoute());
        expect(await screen.findByText('Paste image', opts)).toBeTruthy();
    });

    it.each([
        ['options-open', 'Internet', 'composer-menu-research'],
        ['options-open-chat', 'Change in chat details', 'composer-menu-internet-details'],
    ])('%s opens Message options with the Runs on row', async (name, text) => {
        mockState = name;
        await mount(composerRoute());
        expect((await screen.findAllByText(text, opts)).length).toBeGreaterThan(0);
        expect(screen.getByTestId('composer-menu-runs-on', opts)).toBeTruthy();
    });

    it('attachment-undo shows the Undo bar for the removed file', async () => {
        mockState = 'attachment-undo';
        await mount(composerRoute());
        expect(await screen.findByTestId('attachment-undo-bar', opts)).toBeTruthy();
        expect(screen.queryByText('quarterly-report.pdf', opts)).toBeNull();
    });

    it('queued-undo shows the Undo bar for the removed queued message', async () => {
        mockState = 'queued-undo';
        await mount(composerRoute());
        expect(await screen.findByTestId('queued-undo-bar', opts)).toBeTruthy();
        expect(screen.queryByText('Then draft a short summary for the team', opts)).toBeNull();
    });

    it('menuQueuedFailed says the queued switch failed, with the model and the reason', async () => {
        mockState = 'menuQueuedFailed';
        await mount(composerRoute());
        const notice = await screen.findByTestId('run-mode-switch-error', opts);
        expect(within(notice).getByText(/Couldn't switch to .*Qwen3\.6/, opts)).toBeTruthy();
        expect(within(notice).queryByText(/not answering/, opts) ?? screen.queryByText(/not answering/, opts)).toBeTruthy();
    });

    it('menuCloud asks for consent before a cloud model, with the provider notice', async () => {
        mockState = 'menuCloud';
        await mount(composerRoute());
        await fireEvent.press(await screen.findByTestId('model-row-accounts/fireworks/models/qwen3p6', opts));
        expect(await screen.findByText(/Chat history is sent to Fireworks AI/, opts)).toBeTruthy();
        expect(screen.getByText('Use Qwen3.6', opts)).toBeTruthy();
    });

    it('menuNeverStarted shows the download-never-started message', async () => {
        mockState = 'menuNeverStarted';
        await mount(composerRoute());
        expect(await screen.findByText(/never started/, opts)).toBeTruthy();
    });

    it.each([
        ['permissionMenu', 'Permission mode'],
        ['permissionMenu', /GAIA asks before it edits files/],
        ['permissionMenu', /Runs every tool and command without asking/],
        ['permissionAsk', 'Ask'],
        ['permissionFull', 'Full access'],
        ['permissionChecking', 'Checking…'],
        ['permissionUnknown', 'Unknown'],
        ['permissionFullWaiting', /The question already waiting still needs your answer/],
        ['permissionAuto', 'Auto'],
        ['permissionAutoMenu', /Routine work runs/],
        ['permissionAutoWaiting', /Auto starts from the next step/],
        ['private-on', 'Private'],
        ['private-menu', 'Private chat'],
        ['private-menu', /Not saved to memory/],
        ['pasteOffer', /Pasted text · 205 lines/],
        ['spendOpen', 'Cloud spending'],
        ['spendOpen', /Not counted: 1 stopped answer/],
        ['folder-own', "GAIA's folder"],
    ])('%s shows %s', async (name, text) => {
        mockState = name as string;
        await mount(composerRoute());
        expect((await screen.findAllByText(text, opts)).length).toBeGreaterThan(0);
    });

    it('spend shows the chip with the at-least floor and no sheet', async () => {
        mockState = 'spend';
        await mount(composerRoute());
        expect(await screen.findByLabelText(/Cloud spending: ≥ .* in this chat/, opts)).toBeTruthy();
        expect(screen.queryByText('Cloud spending', opts)).toBeNull();
    });

    it('held shows two messages waiting for GAIA to start', async () => {
        mockState = 'held';
        await mount(composerRoute());
        expect(await screen.findAllByText('Sends when GAIA is ready.', opts)).toHaveLength(1);
        expect(screen.getAllByTestId(/^queued-remove-/, opts)).toHaveLength(2);
    });

    it.each([
        ['retry-sheet', 'Retry with…'],
        ['retry-loading', 'Loading models…'],
        ['retry-error', /did not answer/],
        ['compare-ready', 'Compare answers'],
        ['compare-running', 'Compare answers'],
        ['compare-failed', /Not enough free memory/],
    ])('%s renders', async (name, text) => {
        expect(COMPARE_STATES).toContain(name);
        mockState = name as string;
        await mount(messagesRoute());
        expect(await screen.findByText(text, opts)).toBeTruthy();
    });

    it('pickFailed shows the load failure at rest', async () => {
        mockState = 'pickFailed';
        await mount(composerRoute());
        expect(await screen.findByText(/Couldn't load/, opts)).toBeTruthy();
    });

    it('compare-failed shows our sentence with the PC text on its own line', async () => {
        mockState = 'compare-failed';
        await mount(messagesRoute());
        expect(await screen.findByText(translator('en')('mobileApp.error.httpNoDetail'), opts)).toBeTruthy();
        expect(screen.getByText('Not enough free memory to load the model.', opts)).toBeTruthy();
    });
});

describeNative('composer gallery keyboard', () => {
    beforeEach(() => sheetStore.reset());

    it('skills docks the composer in the screen footer and keeps it mounted while typing', async () => {
        mockState = 'skills';
        await mount(composerRoute());
        const input = await screen.findByTestId('composer-input', opts);
        expect(within(screen.getByTestId('screen-footer', opts)).getByTestId('composer-input', opts)).toBeTruthy();
        await fireEvent(input, 'focus');
        await fireEvent.changeText(input, '/triage');
        expect(within(screen.getByTestId('screen-footer', opts)).getByTestId('composer-input', opts)).toBeTruthy();
    });
});
