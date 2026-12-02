// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';

import { useSession } from '@/data';
import { AppErrorBoundary } from '@/features/errors/AppErrorBoundary';
import { ChatScreen } from '@/features/chat/ChatScreen';
import { leaveMissingChat } from '@/features/nav/launch';
import { openLibrary } from '@/features/nav/libraryEntry';
import { COMPOSER_FOCUS_KEYS } from '@/features/nav/focusKeys';
import { useRefetchOnFocus } from '@/features/nav/useRefetchOnFocus';

export default function ChatRoute() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const router = useRouter();
    useRefetchOnFocus(COMPOSER_FOCUS_KEYS);
    const { error } = useSession(id);
    useEffect(() => {
        if (error) leaveMissingChat(error, router);
    }, [error, router]);
    return (
        <AppErrorBoundary resetKey={id}>
            <ChatScreen sessionId={id} onManageDocuments={() => openLibrary(router, id)} />
        </AppErrorBoundary>
    );
}
