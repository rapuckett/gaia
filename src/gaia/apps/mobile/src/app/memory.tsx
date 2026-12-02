// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRouter } from 'expo-router';

import { MemoryScreen } from '@/features/memory';
import { openChat } from '@/features/nav/navigation';
import { MEMORY_FOCUS_KEYS } from '@/features/nav/focusKeys';
import { useRefetchOnFocus } from '@/features/nav/useRefetchOnFocus';
import { settingsHref } from '@/features/settings/settingsHref';

export default function Memory() {
    const router = useRouter();
    useRefetchOnFocus(MEMORY_FOCUS_KEYS);
    return (
        <MemoryScreen
            onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
            onOpenChat={(id) => openChat(router, id)}
            onChangeAgent={() => router.push(settingsHref('model'))}
        />
    );
}
