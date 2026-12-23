// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as messageQueue from '@webui/utils/messageQueue';

import { GaiaError } from '@/api/errors';
import type { WaitingFirst } from '@/features/composer/composerQueue';
import type { ChatTurn } from '@/state/chatStreams';

export interface FirstSendDeps {
    createSession: () => Promise<{ id: string }>;
    // Resolves false when the chat exists but the send could not start.
    deliver: (sessionId: string, text: string) => Promise<boolean | void>;
    // The same for a message waiting in line: one GAIA never answered resolves too, and the chat settles it.
    deliverWaiting?: (sessionId: string, text: string) => Promise<boolean | void>;
    // Texts typed while the chat was being created; taking them empties that list.
    takeHeld: () => string[];
    // Moves the held texts into the chat's queue and sends them in order.
    flush: (sessionId: string) => Promise<void>;
    queueHeld: (sessionId: string, items: messageQueue.QueuedMessage[]) => void;
    // Takes what was typed since into the chat's box; false leaves it here.
    carryDraft?: (sessionId: string, text: string) => boolean;
    describeError: (err: unknown) => string;
    // The PC's own words for the failure, kept off the sentence `describeError` gives.
    describeDetail?: (err: unknown) => string | undefined;
    firstNotSent: string;
}

export interface FirstSendState {
    text: string;
    // From the first Send until the chat's first turn is under way.
    sending: boolean;
    error: string | null;
    errorDetail?: string;
    // The first message, shown at once while its chat is made.
    opening: string | null;
    // The chat to open once its first turn is under way.
    open: string | null;
    // The chat whose first turn is being waited on.
    waiting: string | null;
}

export interface FirstSend {
    getState: () => FirstSendState;
    subscribe: (listener: () => void) => () => void;
    setText: (text: string | ((current: string) => string)) => void;
    submit: (message: string, hold: (text: string) => void) => Promise<void>;
    // Makes the chat for messages already waiting in line; on failure they stay there, and the box is never touched.
    sendWaiting: (take: () => WaitingFirst | undefined) => Promise<void>;
    // Feed the chat's turn once it exists: opens the chat, or puts the message back on failure.
    observe: (turn: ChatTurn | undefined) => void;
    setDeps: (deps: FirstSendDeps) => void;
}

// Creates the chat on the first send; messages typed meanwhile wait and follow into it.
export function createFirstSend(initialDeps: FirstSendDeps, initialText = ''): FirstSend {
    let state: FirstSendState = { text: initialText, sending: false, opening: null, error: null, open: null, waiting: null };
    let deps = initialDeps;
    let pending: { id: string; message: string } | null = null;
    const listeners = new Set<() => void>();

    const set = (patch: Partial<FirstSendState>) => {
        state = { ...state, ...patch };
        listeners.forEach((l) => l());
    };

    const putBack = (message: string, error: string, errorDetail?: string) => {
        // Nothing was sent, so every message goes back in the box.
        set({ text: [message, ...deps.takeHeld()].join('\n\n'), error, errorDetail, sending: false, opening: null, waiting: null });
    };

    const opened = (id: string) => {
        void deps.flush(id);
        const carried = state.text.trim() !== '' && deps.carryDraft?.(id, state.text) === true;
        set({ sending: false, open: id, waiting: null, ...(carried && { text: '' }) });
    };

    return {
        getState: () => state,
        subscribe: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        setText: (text) => set({ text: typeof text === 'function' ? text(state.text) : text }),
        setDeps: (next) => {
            deps = next;
        },
        submit: async (message, hold) => {
            if (!message) return;
            if (state.sending) {
                hold(message);
                set({ text: '' });
                return;
            }
            set({ sending: true, opening: message, error: null, errorDetail: undefined, text: '' });
            try {
                const session = await deps.createSession();
                const sent = await deps.deliver(session.id, message);
                if (sent === false) {
                    const failed = deps
                        .takeHeld()
                        .map((text) => ({ ...messageQueue.item(text, 'failed'), error: deps.firstNotSent }));
                    deps.queueHeld(session.id, failed);
                    set({ sending: false, open: session.id });
                    return;
                }
                pending = { id: session.id, message };
                set({ waiting: session.id });
            } catch (err) {
                putBack(message, deps.describeError(err), deps.describeDetail?.(err));
            }
        },
        sendWaiting: async (take) => {
            const first = state.sending ? undefined : take();
            if (!first) return;
            set({ sending: true, opening: first.text, error: null, errorDetail: undefined });
            try {
                const session = await deps.createSession();
                const sending = (deps.deliverWaiting ?? deps.deliver)(session.id, first.text);
                first.handedOver();
                if ((await sending) === false) throw new GaiaError('newChat.firstNotSent');
                // GAIA has it or may have it: the chat settles which, and it never starts another chat.
                first.sent();
                opened(session.id);
            } catch (err) {
                first.failed(err);
                set({ sending: false, opening: null });
            }
        },
        observe: (turn) => {
            if (!pending || turn?.status === 'connecting') return;
            const { id, message } = pending;
            pending = null;
            if (turn?.error && turn.status === 'idle') {
                putBack(message, deps.describeError(turn.error), deps.describeDetail?.(turn.error));
                return;
            }
            opened(id);
        },
    };
}
