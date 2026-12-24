// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';

import { item } from '@webui/utils/messageQueue';

import { useComposerQueueStore } from './composerQueue';

/** Developer gallery: messages waiting in a chat's line (`''` is the new chat) while the scene is open. */
export function useWaitingScene(chat: string, texts: readonly string[] | undefined): void {
    useEffect(() => {
        if (!texts) return undefined;
        useComposerQueueStore.setState({ byChat: { [chat]: texts.map((text) => item(text, 'queued')) } });
        return () => useComposerQueueStore.setState({ byChat: {} });
    }, [chat, texts]);
}
