// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { openLibrary } from '@/features/nav/libraryEntry';
import { COMPOSER_FOCUS_KEYS } from '@/features/nav/focusKeys';
import { useRefetchOnFocus } from '@/features/nav/useRefetchOnFocus';
import { NewChatScreen } from '@/features/new-chat';

export default function NewChat() {
    const router = useRouter();
    useRefetchOnFocus(COMPOSER_FOCUS_KEYS);
    const { prompt, promptId } = useLocalSearchParams<{ prompt?: string; promptId?: string }>();
    const open = useCallback(
        (id: string) => router.replace({ pathname: '/chat/[id]', params: { id } }),
        [router],
    );
    return <NewChatScreen onOpen={open} onChooseDocuments={() => openLibrary(router)} prompt={prompt ? { id: promptId ?? prompt, text: prompt } : undefined} />;
}
