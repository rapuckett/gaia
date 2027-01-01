// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LOCALES } from '@webui/i18n/registry';

import SettingsGalleryRoute from '@/app/dev/settings';
import { NewChatScenes } from '@/features/new-chat/NewChatScenes';
import { SETUP_SCENES } from '@/features/setup/devScenes';
import { SetupSceneView } from '@/features/setup/SetupSceneView';
import { translator } from '@/i18n/useT';
import { useLocaleStore } from '@/state/locale';
import { walk } from '@/test-support/a11y';
import { sheetStore } from '@/ui/overlays/sheetStore';

import { ChatGallery } from './ChatGallery';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('./header', () => ({ ChatHeader: () => null }));
jest.mock('@/features/nav/ScreenHeader', () => ({ ScreenHeader: () => null }));
let mockState: string | undefined;
jest.mock('expo-router', () => ({
    useIsFocused: () => true,
    Redirect: () => null,
    router: { push: jest.fn(), replace: jest.fn() },
    useLocalSearchParams: () => ({ state: mockState }),
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }),
    usePathname: () => '/dev',
}));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

/** Lowercase, without soft hyphens or joiners, and with plain hyphens, so a name is found however a line may break in it. */
const plain = (text: string) => text.replace(/[\u00AD\u2060\u200B]/g, '').replace(/[\u2010\u2011]/g, '-').toLowerCase();
const namesIn = (code: string) => {
    const names = [code, 'en'].flatMap((c) => [translator(c).bare('setup.agent.gaiapy'), translator(c).bare('setup.agent.gaiacpp'), translator(c).bare('setup.test.finishOnPython')]);
    return [...new Set(names.map(plain))];
};

const settings = (name: string): [string, () => ReactNode] => [name, () => {
    mockState = name;
    return <SettingsGalleryRoute />;
}];
const setup = (name: string): [string, () => ReactNode] => [name, () => <SetupSceneView found={SETUP_SCENES[name]!} />];

const ONE: [string, () => ReactNode][] = [
    ['a chat', () => <ChatGallery state="one-agent" />],
    ['a reply whose agent is missing', () => <ChatGallery state="one-agent-recovery" />],
    ['a reply whose agent cannot be downloaded', () => <ChatGallery state="one-agent-try-again" />],
    ['a reply the agent stopped on', () => <ChatGallery state="one-agent-native-failed" />],
    ['a new chat', () => <NewChatScenes state="new-chat-one-agent" />],
    ['a new chat with the agent missing', () => <NewChatScenes state="new-chat-agent-missing" />],
    ['a new chat with a damaged agent', () => <NewChatScenes state="new-chat-agent-invalid" />],
    ['a new chat with no agent to download', () => <NewChatScenes state="new-chat-agent-cant-download" />],
    settings('model-one-agent'),
    settings('model-one-agent-missing'),
    settings('model-one-agent-outdated'),
    settings('mode-local'),
    settings('mem-one-agent'),
    settings('features-auto'),
    settings('features-full'),
    settings('dev-off'),
    settings('voice-settings'),
    setup('models/default'),
    setup('plan/default'),
    setup('ready/cards'),
    setup('test/failed-native'),
    setup('test/failed-native-missing'),
];
const TWO: [string, () => ReactNode][] = [
    ['a chat', () => <ChatGallery state="agent-fast" />],
    ['a new chat', () => <NewChatScenes state="new-chat-agent-fast" />],
    settings('model-agent-gaiacpp'),
    settings('mode-fast-agent'),
    settings('mem-fast-agent'),
    setup('plan/old-pc'),
    setup('models/agent-compare'),
    setup('test/failed-native-old-pc'),
];

const SPOKEN = ['accessibilityLabel', 'aria-label', 'accessibilityHint', 'placeholder', 'title'];

/** Everything the screen says,visible or read aloud, once its reads have answered. */
async function wordsOf(scene: () => ReactNode): Promise<string> {
    await render(
        <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
            {scene()}
        </SafeAreaProvider>,
    );
    const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 80))));
    await settle();
    const more = screen.queryByTestId('features-customize-toggle');
    if (more) await fireEvent.press(more);
    await settle();
    const said = walk().flatMap(({ props, children }) => [
        ...SPOKEN.map((key) => props[key]),
        (props.accessibilityValue as { text?: string } | undefined)?.text,
        (children ?? []).filter((c) => typeof c === 'string').join(''),
    ]);
    return plain(said.filter((s) => typeof s === 'string' && s !== '').join('\n'));
}

describeNative('a failed reply on a PC with one agent', () => {
    it.each([
        ['one-agent-recovery', 'agent-recovery-download'],
        ['one-agent-try-again', 'agent-recovery-try-again'],
    ] as const)('%s shows the card with its one button, in place of the reply\'s own', async (state, button) => {
        await wordsOf(() => <ChatGallery state={state} />);
        expect(screen.getByTestId(button)).toBeTruthy();
        expect(screen.queryByTestId('try-again')).toBeNull();
    });
});

describeNative.each(LOCALES.map((l) => l.meta.code))('the two agent names in %s', (code) => {
    beforeEach(() => useLocaleStore.setState({ locale: code }));
    afterEach(async () => {
        await screen.unmount();
        // Awaited: an act left open empties every later render in this file.
        await act(async () => {
            sheetStore.reset();
            useLocaleStore.setState(useLocaleStore.getInitialState());
        });
    });

    it.each(ONE)('never show on a PC with one agent: %s', async (_name, scene) => {
        const words = await wordsOf(scene);
        expect(words.length).toBeGreaterThan(100);
        expect(namesIn(code).filter((name) => words.includes(name))).toEqual([]);
    });

    it.each(TWO)('still show on an older PC: %s', async (_name, scene) => {
        const words = await wordsOf(scene);
        expect(namesIn(code).filter((name) => words.includes(name))).not.toEqual([]);
    });
});
