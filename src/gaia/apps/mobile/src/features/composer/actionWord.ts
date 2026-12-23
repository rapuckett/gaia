// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import type { MessageKey } from '@webui/i18n/registry';

export type ActionKind = 'send' | 'queue' | 'answer' | 'stop';

export interface ActionState {
    running: boolean;
    hasContent: boolean;
    answering: boolean;
    stopping: boolean;
}

/** The desktop's four words: a waiting question is answered, a running reply with text queues, a running reply alone stops, otherwise send. */
export function actionKind({ running, hasContent, answering }: Omit<ActionState, 'stopping'>): ActionKind {
    if (running && (hasContent || answering)) return answering ? 'answer' : 'queue';
    return running ? 'stop' : 'send';
}

/** The desktop's key for the word on the action button. */
export function actionWordKey(state: ActionState): MessageKey {
    switch (actionKind(state)) {
        case 'answer':
            return 'composer.answerWord';
        case 'queue':
            return 'composer.queueWord';
        case 'stop':
            return state.stopping ? 'composer.stopping' : 'composer.stop';
        default:
            return 'composer.send';
    }
}
