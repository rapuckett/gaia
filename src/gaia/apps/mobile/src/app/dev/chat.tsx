// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { CHAT_STATES, ChatGallery, type ChatGalleryState } from '@/features/chat/ChatGallery';
import { devGalleryEnabled } from '@/features/dev/devGallery';
import { KeyedScene } from '@/features/dev/KeyedScene';
import { useLocaleStore } from '@/state/locale';

/** The chat screen with a turn running; `?state=…`, `?model=none` (no model reported), `&lang=ar` for another language. */
export default function ChatGalleryRoute() {
    const { state, model, lang } = useLocalSearchParams<{ state?: string; model?: string; lang?: string }>();
    useEffect(() => {
        if (!lang || !devGalleryEnabled()) return;
        const before = useLocaleStore.getState().locale;
        useLocaleStore.setState({ locale: lang });
        return () => useLocaleStore.setState({ locale: before });
    }, [lang]);
    if (!devGalleryEnabled()) return <Redirect href="/" />;
    const picked = CHAT_STATES.find((s) => s === state) ?? 'running-empty';
    const props = { state: picked as ChatGalleryState, model: model === 'none' ? ('none' as const) : undefined };
    return <KeyedScene sceneKey={`${picked}|${model ?? ''}`} scene={ChatGallery} props={props} />;
}
