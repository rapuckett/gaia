// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';

import { Composer } from '@/features/composer';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { SettingsListScreen } from '@/features/settings';
import { COMMON } from '@/features/setup/devScenes';
import { useLocaleStore } from '@/state/locale';
import { fakeHardwareKeyboard } from '@/test-support/fakeHardwareKeyboard';
import { Screen, UIProvider } from '@/ui';

type KeyboardScene = 'focus' | 'current' | 'composer' | 'search-results' | 'search-none';
const SCENES: readonly KeyboardScene[] = ['focus', 'current', 'composer', 'search-results', 'search-none'];

/** Holds the fake keyboard attached while the scene shows (the screens hear it arrive); `keys` are pressed once they listen. */
function useFakeKeyboard(keys: Parameters<ReturnType<typeof fakeHardwareKeyboard>['press']>[0][]) {
    useEffect(() => {
        const keyboard = fakeHardwareKeyboard({ inUse: true });
        const presses = setTimeout(() => keys.forEach((key) => keyboard.press(key)), 100);
        return () => {
            clearTimeout(presses);
            keyboard.restore();
        };
        // The keys are fixed per scene, which remounts on a change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
}

function Scene({ state, lang }: { state: KeyboardScene; lang?: string }) {
    const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [client] = useState(() => createFakeClient({ ...COMMON }));
    const [text, setText] = useState('What changed in the last build?');
    useEffect(() => {
        if (!lang) return;
        const before = useLocaleStore.getState().locale;
        useLocaleStore.setState({ locale: lang });
        return () => useLocaleStore.setState({ locale: before });
    }, [lang]);
    // Three Downs from General move the outline to Agent & model while General stays current; Up then Down puts it back on the current row.
    useFakeKeyboard(state === 'focus' ? ['down', 'down', 'down'] : state === 'current' ? ['up', 'down'] : []);
    useEffect(() => {
        if (Platform.OS !== 'web' || state !== 'composer') return;
        // The browser draws its own field outline; the phone draws none, so the shot hides it to show the caret only.
        const style = document.createElement('style');
        style.textContent = 'textarea{outline:none !important}';
        document.head.appendChild(style);
        return () => style.remove();
    }, [state]);
    return (
        <QueryClientProvider client={queryClient}>
            <GaiaClientProvider client={client}>
                <UIProvider>
                    {state === 'composer' ? (
                        <Screen keyboard="avoid" footerBleed footer={<Composer value={text} onChange={setText} onSend={() => setText('')} />} />
                    ) : (
                        <SettingsListScreen
                            initialSection={state === 'current' ? 'model' : 'general'}
                            initialQuery={state === 'search-results' ? 'dark mode' : state === 'search-none' ? 'zzzz' : undefined}
                        />
                    )}
                </UIProvider>
            </GaiaClientProvider>
        </QueryClientProvider>
    );
}

/**
 * A hardware keyboard on a fake (`?state=focus|current|composer|search-results|search-none`, `&lang=ar`): the Settings search with results ("dark mode") and with none, the Settings sections with the outline on a section that isn't current,
 * the outline on the current one, and the message box, which keeps focus after a send (`#tap=composer-send`).
 */
export default function KeyboardGalleryRoute() {
    const { state = 'focus', lang } = useLocalSearchParams<{ state?: string; lang?: string }>();
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const scene = (SCENES as readonly string[]).includes(state) ? (state as KeyboardScene) : 'focus';
    return <KeyedScene sceneKey={`${scene}:${lang ?? ''}`} scene={Scene} props={{ state: scene, lang }} />;
}
