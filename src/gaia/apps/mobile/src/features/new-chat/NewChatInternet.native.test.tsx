// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { SystemStatus } from '@webui/types';
import { GaiaApiError } from '@/api/errors';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { UIProvider } from '@/ui';

import { NewChatScreen } from './NewChatScreen';

jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
    usePathname: () => '/dev/composer',
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

const READY = {
    lemonade_running: true, context_size_sufficient: true, model_context_size: 65536, download_progress: null,
    init_state: 'ready', model_loaded: 'Gemma-4-E4B-it-GGUF',
} as unknown as SystemStatus;

async function mount(refuse = false) {
    const order: string[] = [];
    const fake = createFakeClient({ status: READY });
    const client = {
        ...fake,
        setInternet: jest.fn(async (_id: string, on: boolean) => {
            order.push(`internet:${on}`);
            if (refuse) throw new GaiaApiError(409, 'This agent keeps its own network rules');
            return { folders: [], removed: [], internet: on, internet_enforced: true } as unknown as Awaited<ReturnType<typeof fake.setInternet>>;
        }),
        sendMessage: ((...args: Parameters<typeof fake.sendMessage>) => {
            order.push('send');
            return fake.sendMessage(...args);
        }) as typeof fake.sendMessage,
    };
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <UIProvider>
                        <NewChatScreen onOpen={() => undefined} onChooseDocuments={() => undefined} initialText="Plan the trip" />
                    </UIProvider>
                </GaiaClientProvider>
            </QueryClientProvider>
        </SafeAreaProvider>,
    );
    return { client, order };
}

describeNative('new chat internet chip', () => {
    it('shows Internet: On before the first message and Off once pressed', async () => {
        await mount();
        const chip = await screen.findByTestId('internet-chip');
        expect(chip.props.accessibilityLabel).toBe('Internet for this chat: On');
        await fireEvent.press(chip);
        expect(screen.getByTestId('internet-chip').props.accessibilityLabel).toBe('Internet for this chat: Off');
        expect(screen.getAllByText(/Internet: Off/).length).toBeGreaterThan(0);
    });

    it('turned off, switches the chat offline before the first message is sent', async () => {
        const { client, order } = await mount();
        await fireEvent.press(await screen.findByTestId('internet-chip'));
        await fireEvent.press(await screen.findByTestId('composer-send'));
        await waitFor(() => expect(order).toContain('send'));
        expect(client.setInternet).toHaveBeenCalledWith('fake-1', false);
        expect(order.indexOf('internet:false')).toBeGreaterThanOrEqual(0);
        expect(order.indexOf('internet:false')).toBeLessThan(order.indexOf('send'));
    });

    it('left on, never touches the internet switch', async () => {
        const { client, order } = await mount();
        await fireEvent.press(await screen.findByTestId('composer-send'));
        await waitFor(() => expect(order).toContain('send'));
        expect(client.setInternet).not.toHaveBeenCalled();
    });

    it('a refused switch keeps the message unsent and shows the reason', async () => {
        const { order } = await mount(true);
        await fireEvent.press(await screen.findByTestId('internet-chip'));
        await fireEvent.press(await screen.findByTestId('composer-send'));
        expect((await screen.findAllByText(/keeps its own network rules/)).length).toBeGreaterThan(0);
        expect(order).not.toContain('send');
        expect(screen.getByDisplayValue('Plan the trip')).toBeTruthy();
    });
});
