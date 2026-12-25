// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';

import { useSession } from '@/data';
import { AppErrorBoundary } from '@/features/errors/AppErrorBoundary';
import { ChatScreen } from '@/features/chat/ChatScreen';
import { PageShown } from '@/features/composer/pageShown';
import { leaveMissingChat } from '@/features/nav/launch';
import { openLibrary } from '@/features/nav/libraryEntry';
import { COMPOSER_FOCUS_KEYS } from '@/features/nav/focusKeys';
import { forgetOpenedChat, useChatOfAnotherPc } from '@/features/nav/openedChat';
import { useRefetchOnFocus } from '@/features/nav/useRefetchOnFocus';
import { Screen } from '@/ui';

export default function ChatRoute() {
    const { id } = useLocalSearchParams<{ id: string }>();
    return useChatOfAnotherPc(id) ? <AnotherPcsChat /> : <ChatPage id={id} />;
}

/** Asks the PC in use nothing: the chat isn't its own. The page can be behind another one, which stays; seen, it gives way to Home. */
function AnotherPcsChat() {
    const router = useRouter();
    const focused = useIsFocused();
    useEffect(() => {
        if (focused) router.replace('/');
    }, [focused, router]);
    return <Screen />;
}

function ChatPage({ id }: { id: string }) {
    const router = useRouter();
    useRefetchOnFocus(COMPOSER_FOCUS_KEYS);
    const { error } = useSession(id);
    useEffect(() => {
        if (error && leaveMissingChat(error, router)) forgetOpenedChat();
    }, [error, router]);
    return (
        <AppErrorBoundary resetKey={id}>
            <PageShown.Provider value={useIsFocused()}>
                <ChatScreen sessionId={id} onManageDocuments={() => openLibrary(router, id)} />
            </PageShown.Provider>
        </AppErrorBoundary>
    );
}
