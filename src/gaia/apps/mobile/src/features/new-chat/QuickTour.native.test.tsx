// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SystemStatus } from '@/api/client.types';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { holdAppStorage, releaseAppStorage } from '@/state/appStorage';
import { useDemoStore } from '@/state/demo';
import { usePcReachStore, type PcReach } from '@/state/pcReach';
import { PRESSABLE_MIN_SIZE, UIProvider } from '@/ui';

import { NewChatScreen } from './NewChatScreen';
import { useQuickTourStore } from './quickTour';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('@/ui/controls/DotGrid', () => ({ DotGrid: () => null }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;
const t = translator('en');
const EXAMPLE = t.bare('tour.prompt.example');
const ready = { init_state: 'ready', lemonade_running: true } as SystemStatus;
const opts = { includeHiddenElements: true };

async function mount({ paired = true, reach = 'answered' as PcReach, initialText = '' } = {}) {
    usePcReachStore.setState({ reach });
    const client = createFakeClient({ status: ready });
    const view = await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={paired ? client : null}>
                    <UIProvider>
                        <NewChatScreen onOpen={jest.fn()} onChooseDocuments={jest.fn()} initialText={initialText} />
                    </UIProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    return { client, view };
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
const tour = () => screen.queryByTestId('quick-tour', opts);
const saved = () => AsyncStorage.getItem('gaia:quick-tour');
const press = (testID: string) => fireEvent.press(screen.getByTestId(testID, opts));
const box = () => screen.getByTestId('composer-input', opts).props.value;

describeNative('the quick tour on a new chat', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
        useQuickTourStore.setState(useQuickTourStore.getInitialState(), true);
    });
    afterEach(() => {
        usePcReachStore.setState({ reach: 'answered' });
        useDemoStore.setState(useDemoStore.getInitialState(), true);
    });

    it('goes from the invitation through three steps, then stays away', async () => {
        const { view } = await mount();
        expect(await screen.findByText(t('mobileApp.tour.invite'), opts)).toBeTruthy();
        await press('quick-tour-open');
        expect(screen.getByText(t('tour.prompt.hint'), opts)).toBeTruthy();
        expect(screen.queryByTestId('quick-tour-back', opts)).toBeNull();
        await press('quick-tour-next');
        expect(screen.getByText(t('mobileApp.tour.files'), opts)).toBeTruthy();
        expect(screen.queryByTestId('quick-tour-try', opts)).toBeNull();
        await press('quick-tour-back');
        expect(screen.getByText(t('tour.prompt.hint'), opts)).toBeTruthy();
        await press('quick-tour-next');
        await press('quick-tour-next');
        expect(screen.getByText(t('tour.privacy.hint'), opts)).toBeTruthy();
        expect(screen.getByText(t('voice.gotIt'), opts)).toBeTruthy();
        await press('quick-tour-next');
        await waitFor(() => expect(tour()).toBeNull());
        expect(await saved()).toBe('done');

        await view.unmount();
        useQuickTourStore.setState(useQuickTourStore.getInitialState(), true);
        await mount();
        await settle();
        expect(tour()).toBeNull();
    });

    it('makes the whole invitation one button, and the close button another', async () => {
        await mount();
        await screen.findByTestId('quick-tour', opts);
        const start = screen.getByRole('button', { name: t('mobileApp.tour.startLabel'), ...opts });
        expect(start.props.accessibilityHint).toBe(t('mobileApp.tour.invite'));
        expect(within(start).getByTestId('quick-tour-surface', opts)).toBeTruthy();
        expect(within(start).queryByTestId('quick-tour-close', opts)).toBeNull();
    });

    it('keeps the close button in the top end corner at every step', async () => {
        await mount();
        await screen.findByTestId('quick-tour', opts);
        const corner = () => StyleSheet.flatten(screen.getByTestId('quick-tour-corner', opts).props.style);
        expect(corner()).toMatchObject({ position: 'absolute', end: 0 });
        await press('quick-tour-open');
        expect(corner()).toMatchObject({ position: 'absolute', end: 0 });
    });

    it("puts the invitation's arrow on the close button's center line", async () => {
        await mount();
        await screen.findByTestId('quick-tour', opts);
        const card = StyleSheet.flatten(screen.getByTestId('quick-tour-surface', opts).props.style);
        const arrow = StyleSheet.flatten(screen.getByTestId('quick-tour-arrow', opts).props.style);
        expect(Number(card.borderWidth) + Number(card.padding) + Number(arrow.width) / 2).toBe(PRESSABLE_MIN_SIZE / 2);
    });

    it('fades the page above the message box only while there is more below', async () => {
        await mount();
        await screen.findByTestId('quick-tour', opts);
        const body = screen.getByTestId('new-chat-scroll', opts);
        const fade = () => screen.queryByTestId('screen-fade', opts);
        await fireEvent(body, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 400 } } });
        await fireEvent(body, 'contentSizeChange', 320, 400);
        expect(fade()).toBeNull();
        await fireEvent(body, 'contentSizeChange', 320, 700);
        expect(fade()).toBeTruthy();
    });

    it('closes for good from the invitation', async () => {
        await mount();
        await screen.findByTestId('quick-tour', opts);
        await press('quick-tour-close');
        await waitFor(() => expect(tour()).toBeNull());
        expect(await saved()).toBe('done');
    });

    it('puts the example in the box without sending it', async () => {
        const { client } = await mount();
        await screen.findByTestId('quick-tour', opts);
        await press('quick-tour-open');
        await press('quick-tour-try');
        expect(box()).toBe(EXAMPLE);
        expect(client.sent).toEqual([]);
        expect(tour()).not.toBeNull();
    });

    it('adds the example under text already in the box', async () => {
        await mount({ initialText: 'My own words' });
        await screen.findByTestId('quick-tour', opts);
        await press('quick-tour-open');
        await press('quick-tour-try');
        expect(box()).toBe(`My own words\n\n${EXAMPLE}`);
    });

    it('ends when a first message is sent past it', async () => {
        const { client } = await mount();
        await screen.findByTestId('quick-tour', opts);
        await fireEvent.changeText(screen.getByTestId('composer-input', opts), 'Plan my week');
        await press('composer-send');
        await waitFor(() => expect(client.sent).toHaveLength(1));
        expect(await saved()).toBe('done');
    });

    it.each([
        ['no PC paired', { paired: false }],
        ['a PC that has not answered', { reach: 'unknown' as const }],
        ['a PC out of reach', { reach: 'unreachable' as const }],
    ])('stays away with %s, and is not used up', async (_name, options) => {
        await mount(options);
        await settle();
        expect(tour()).toBeNull();
        expect(await saved()).toBeNull();
    });

    it("stays away in the demo and leaves the phone's own record alone", async () => {
        holdAppStorage();
        useDemoStore.setState({ phase: 'on' });
        await mount();
        await settle();
        expect(tour()).toBeNull();
        expect(useQuickTourStore.getState().status).toBe('unread');
        releaseAppStorage();
        expect(await saved()).toBeNull();
    });

    it('reads each step out on iPhone', async () => {
        if (Platform.OS !== 'ios') return;
        const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
        await mount();
        await screen.findByTestId('quick-tour', opts);
        await press('quick-tour-open');
        expect(said).toHaveBeenLastCalledWith(`1 / 3. ${t('tour.prompt.title')}. ${t('tour.prompt.hint')}`);
        said.mockRestore();
    });
});
