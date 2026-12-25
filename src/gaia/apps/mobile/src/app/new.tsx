// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useIsFocused, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { PageShown } from '@/features/composer/pageShown';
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
    const navigation = useNavigation();
    const onLeft = useCallback(
        (then: () => void) => {
            if (navigation.isFocused()) return navigation.addListener('blur', then);
            // Already behind another screen, so no blur is coming.
            then();
            return () => undefined;
        },
        [navigation],
    );
    return (
        <PageShown.Provider value={useIsFocused()}>
            <NewChatScreen onOpen={open} onLeft={onLeft} onChooseDocuments={() => openLibrary(router)} prompt={prompt ? { id: promptId ?? prompt, text: prompt } : undefined} />
        </PageShown.Provider>
    );
}
