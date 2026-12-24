// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { allowCloud, isCloudAllowed, resetCloudConsentForTest } from '@/state/cloudConsent';
import { setAppActivity } from '@/state/appActivity';
import { askConsent, cancelConsentAsks, type ConsentAsk } from '@/state/cloudConsentPrompt';
import { useConnectionStore } from '@/state/connection';
import { Sheet, Text, ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { AllowedProviders } from './AllowedProviders';
import { CloudConsentHost } from './CloudConsentHost';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
const mockOpen = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('expo-web-browser', () => ({ openBrowserAsync: (...args: unknown[]) => mockOpen(...args) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const HIDDEN = { includeHiddenElements: true };
const FIREWORKS: ConsentAsk = { key: 'provider:fireworks', about: 'chat', place: { where: 'cloud', provider: 'fireworks', name: 'Fireworks AI', model: 'glm' } };
const bare = (text: string) => text.replace(/[\u2066-\u2069]/g, '');
const all = () => screen.queryAllByText(/./, HIDDEN).map((n) => bare([n.props.children].flat(9).join(''))).join('\n');

const mount = (extra?: React.ReactNode) =>
    render(
        <ThemeProvider>
            <SheetHost>
                {extra}
                <CloudConsentHost />
            </SheetHost>
        </ThemeProvider>,
    );

describeNative('the cloud question', () => {
    beforeEach(() => {
        sheetStore.reset();
        setAppActivity({ voiceOpen: false });
        mockOpen.mockClear();
    });
    afterEach(() => act(async () => cancelConsentAsks()));

    it('names the provider and model, links the policy, and Continue answers yes', async () => {
        await mount();
        let go: boolean | undefined;
        await act(async () => void askConsent(FIREWORKS).then((v) => (go = v)));
        expect(all()).toContain('Send this chat to Fireworks AI?');
        expect(all()).toContain("This chat uses glm, which runs on Fireworks AI's servers, not on your PC.");
        await fireEvent.press(screen.getByText(/privacy policy/, HIDDEN));
        expect(mockOpen).toHaveBeenCalledWith('https://fireworks.ai/privacy-policy');
        expect(go).toBeUndefined();
        await fireEvent.press(screen.getByTestId('cloud-consent-continue', HIDDEN));
        expect(go).toBe(true);
    });

    it("says so when the PC can't tell, with no policy link", async () => {
        await mount();
        let go: boolean | undefined;
        await act(async () => void askConsent({ key: 'unknown:c', about: 'chat', place: { where: 'unknown' } }).then((v) => (go = v)));
        expect(all()).toContain("GAIA can't tell where this chat is answered");
        expect(all()).not.toContain('privacy policy');
        await fireEvent.press(screen.getByTestId('cloud-consent-cancel', HIDDEN));
        expect(go).toBe(false);
    });

    it("shows over a form's own sheet, and outlives it", async () => {
        const form = (open: boolean) => <Sheet open={open} onClose={() => undefined}><Text>the form</Text></Sheet>;
        const view = await mount(form(true));
        expect(all()).toContain('the form');
        await act(async () => void askConsent(FIREWORKS));
        expect(sheetStore.getState()).toMatchObject({ stacked: [expect.any(String)], queue: [] });
        await act(async () => sheetStore.finished(sheetStore.getState().active!));
        expect(sheetStore.getState().stacked).toEqual([]);
        expect(all()).toContain('Send this chat to Fireworks AI?');
        await view.unmount();
    });

    it('leaves it to voice mode while that covers the app', async () => {
        setAppActivity({ voiceOpen: true });
        await mount();
        await act(async () => void askConsent(FIREWORKS));
        expect(sheetStore.getState().active).toBeUndefined();
    });
});

describeNative('Cloud providers you allowed', () => {
    it("lists this PC's providers, and Ask again removes one", async () => {
        await AsyncStorage.clear();
        resetCloudConsentForTest();
        useConnectionStore.setState({ connection: { baseUrl: 'https://pc', pcId: 'pc-1' } });
        await allowCloud('pc-1', 'fireworks', 'Fireworks AI');
        await allowCloud('pc-2', 'claude', 'Anthropic Claude');
        await render(<ThemeProvider><AllowedProviders /></ThemeProvider>);
        await act(async () => undefined);
        expect(all()).toContain('Fireworks AI');
        expect(all()).not.toContain('Anthropic');
        await fireEvent.press(screen.getByText('Ask again'));
        await act(async () => undefined);
        expect(isCloudAllowed('pc-1', 'fireworks')).toBe(false);
        expect(isCloudAllowed('pc-2', 'claude')).toBe(true);
        expect(all()).toContain('None yet.');
    });
});
