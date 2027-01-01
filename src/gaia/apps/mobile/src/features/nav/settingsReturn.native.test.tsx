// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, renderRouter } from 'expo-router/testing-library';
import { router, Tabs, useLocalSearchParams } from 'expo-router';
import { BackHandler, Platform, Pressable, Text } from 'react-native';

import SettingsIndex from '@/app/settings/index';
import * as SettingsLayout from '@/app/settings/_layout';
import SettingsSection from '@/app/settings/[section]';
import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { OpenSettingsButtons } from '@/features/chat/FailedTurnCard';
import { RouteMemory } from '@/features/nav/settingsReturn';
import { openSettings } from '@/features/settings/openSettings';
import { ThemeProvider } from '@/ui';

jest.mock('react-native-safe-area-context', () => ({
    ...jest.requireActual('react-native-safe-area-context'),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
// expo-router's testing library swaps in this module over jest.setup's mock, and it can't load here.
jest.mock('react-native-reanimated/mock', () => {
    const { View } = jest.requireActual('react-native');
    const fade = { duration: () => fade, reduceMotion: () => fade };
    return {
        __esModule: true,
        default: { View, createAnimatedComponent: (component: unknown) => component },
        FadeIn: fade,
        FadeOut: fade,
        ReduceMotion: { Never: 'never' },
        Easing: { bezier: () => undefined, inOut: () => undefined },
        cancelAnimation: () => undefined,
        LinearTransition: { duration: () => ({ easing: () => undefined }) },
        useAnimatedProps: () => ({}),
        useAnimatedStyle: () => ({}),
        useReducedMotion: () => true,
        useSharedValue: (value: unknown) => ({ value, set() {} }),
        withRepeat: (value: unknown) => value,
        withSequence: (value: unknown) => value,
        withTiming: (value: unknown) => value,
    };
});
jest.mock('@/features/nav/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/skills', () => {
    const { Text: T } = jest.requireActual('react-native');
    return { SkillsBody: () => <T>skills-pane</T>, SeedSkillsAdd: jest.requireActual('react').createContext(false) };
});

function Home() {
    return <Text>home</Text>;
}
function Chat() {
    const { id } = useLocalSearchParams<{ id: string }>();
    return (
        <>
            <Text>{`chat:${id}`}</Text>
            <Pressable accessibilityLabel="chat-link" onPress={() => openSettings('skills')} />
            <OpenSettingsButtons turn={{ kind: 'unknown', raw: false, sections: ['model'], targets: {} }} />
        </>
    );
}
// Tabs stand in for the drawer, which needs native reanimated.
function Documents() {
    const { chat } = useLocalSearchParams<{ chat?: string }>();
    return <Text>{`documents:${chat}`}</Text>;
}
function Root() {
    return (
        <QueryClientProvider client={new QueryClient()}>
            <GaiaClientProvider client={createFakeClient({})}>
                <ThemeProvider>
                    <RouteMemory />
                    <Tabs backBehavior="initialRoute" screenOptions={{ headerShown: false, tabBarStyle: { display: 'none' } }}>
                        <Tabs.Screen name="index" />
                        <Tabs.Screen name="chat/[id]" />
                        <Tabs.Screen name="settings" />
                        <Tabs.Screen name="documents" />
                    </Tabs>
                </ThemeProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

type View = Awaited<ReturnType<typeof mount>>;
async function mount(initialUrl = '/chat/c1') {
    return renderRouter(
        { _layout: Root, index: Home, 'chat/[id]': Chat, 'settings/_layout': SettingsLayout, 'settings/index': SettingsIndex, 'settings/[section]': SettingsSection, documents: Documents },
        { initialUrl },
    );
}

const press = (view: View, label: string) => act(async () => fireEvent.press(view.getByLabelText(label)));
// The system back: runs the newest hardware-back listener, as Android does.
const backListeners: (() => boolean)[] = [];
beforeEach(() => {
    backListeners.length = 0;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
        backListeners.push(handler as () => boolean);
        return { remove: () => void backListeners.splice(backListeners.indexOf(handler as () => boolean), 1) };
    });
});
const systemBack = () => [...backListeners].reverse().some((h) => h());
const settle = () => act(async () => jest.runAllTimers());
const expectChat = (view: View) => {
    expect(view).toHavePathname('/chat/c1');
    expect(view.getByText('chat:c1')).toBeTruthy();
};

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('Settings opened from a chat', () => {
    it('a chat link to Skills: Back goes to the list, the next Back returns to that chat', async () => {
        const view = await mount();
        await act(async () => openSettings('skills'));
        expect(view.getByText('skills-pane')).toBeTruthy();
        await press(view, 'Back');
        expect(view.getByLabelText('Close settings')).toBeTruthy();
        await press(view, 'Close settings');
        await settle();
        expectChat(view);
    });

    it('a failed-turn button to another section: Back, then the system back, returns to that chat', async () => {
        const view = await mount();
        await press(view, 'Open Settings › Model provider');
        expect(view).toHavePathname('/settings/model');
        await press(view, 'Back');
        await act(async () => systemBack());
        await settle();
        expectChat(view);
    });

    it('a section offers Close when opened from a chat, not when opened from the list', async () => {
        const view = await mount();
        await act(async () => openSettings('about'));
        await press(view, 'Close settings');
        await settle();
        expectChat(view);

        await act(async () => router.push('/settings'));
        await act(async () => openSettings('privacy'));
        expect(view).toHavePathname('/settings/privacy');
        expect(view.queryByTestId('settings-section-close')).toBeNull();
        await press(view, 'Back');
        expect(view).toHavePathname('/settings');
    });

    it('returns to a screen with its query intact', async () => {
        const view = await mount('/documents?chat=c1');
        await act(async () => openSettings('about'));
        await press(view, 'Back');
        await press(view, 'Close settings');
        await settle();
        expect(view.getByText('documents:c1')).toBeTruthy();
    });
});
