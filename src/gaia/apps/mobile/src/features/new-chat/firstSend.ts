// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import * as messageQueue from '@webui/utils/messageQueue';

import { GaiaError } from '@/api/errors';
import type { WaitingFirst } from '@/features/composer/composerQueue';
import { isMakingNewChat, startMaking } from '@/features/composer/newChatLine';

export interface FirstSendDeps {
    // Null when the phone turned to another PC meanwhile: nothing may go out there.
    createSession: () => Promise<{ id: string } | null>;
    // Resolves once GAIA has the message or may have it, which the chat settles; false when the send could not start.
    deliver: (sessionId: string, text: string) => Promise<boolean | void>;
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
}

export interface FirstSendState {
    text: string;
    // From the first Send until the chat's own screen has taken over, or the send failed.
    sending: boolean;
    error: string | null;
    errorDetail?: string;
    // The first message, shown at once while its chat is made.
    opening: string | null;
    // The message sent from the box, until its chat holds it.
    unplaced: string | null;
    // The chat to open once its first turn is under way, until its screen has taken over.
    open: string | null;
}

export interface FirstSend {
    getState: () => FirstSendState;
    subscribe: (listener: () => void) => () => void;
    setText: (text: string | ((current: string) => string)) => void;
    submit: (message: string, hold: (text: string) => void) => Promise<void>;
    // Makes the chat for messages already waiting in line; on failure they stay there, and the box is never touched.
    sendWaiting: (take: () => WaitingFirst | undefined) => Promise<void>;
    // The chat's screen has taken over: the start page may show itself again.
    settled: () => void;
    setDeps: (deps: FirstSendDeps) => void;
}

// Creates the chat on the first send; messages typed meanwhile wait and follow into it.
export function createFirstSend(initialDeps: FirstSendDeps, initialText = ''): FirstSend {
    let state: FirstSendState = { text: initialText, sending: false, opening: null, error: null, unplaced: null, open: null };
    let deps = initialDeps;
    const listeners = new Set<() => void>();

    const set = (patch: Partial<FirstSendState>) => {
        state = { ...state, ...patch };
        listeners.forEach((l) => l());
    };

    const putBack = (message: string, error: string, errorDetail?: string) => {
        // Nothing was sent, so every message goes back in the box.
        set({ text: [message, ...deps.takeHeld()].join('\n\n'), error, errorDetail, sending: false, opening: null, unplaced: null });
    };

    const opened = (id: string) => {
        // First, so nothing the flush moves out of the line is drawn as gone from a page still on screen.
        set({ open: id });
        void deps.flush(id);
        const carried = state.text.trim() !== '' && deps.carryDraft?.(id, state.text) === true;
        if (carried) set({ text: '' });
    };

    return {
        getState: () => state,
        subscribe: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        setText: (text) => set({ text: typeof text === 'function' ? text(state.text) : text }),
        settled: () => {
            if (state.open !== null) set({ sending: false, opening: null, open: null });
        },
        setDeps: (next) => {
            deps = next;
        },
        submit: async (message, hold) => {
            if (!message) return;
            if (state.sending) {
                if (state.open !== null) {
                    // The chat is made and about to show: this one belongs in it, not in the line for another.
                    deps.queueHeld(state.open, [messageQueue.item(message, 'queued')]);
                    void deps.flush(state.open);
                } else hold(message);
                set({ text: '' });
                return;
            }
            const made = startMaking();
            set({ sending: true, opening: message, unplaced: message, error: null, errorDetail: undefined, text: '' });
            try {
                const session = await deps.createSession();
                if (!session) {
                    set({ sending: false, opening: null, unplaced: null, text: [message, state.text].filter(Boolean).join('\n\n') });
                    return;
                }
                const sending = deps.deliver(session.id, message);
                // The chat keeps it from here, so it must not come back in the box as well.
                set({ unplaced: null });
                if ((await sending) === false) {
                    // The chat keeps it as Not sent, and what was typed after it waits behind it there.
                    deps.queueHeld(session.id, [{ ...messageQueue.item(message, 'failed'), error: '' }]);
                    opened(session.id);
                    return;
                }
                opened(session.id);
            } catch (err) {
                putBack(message, deps.describeError(err), deps.describeDetail?.(err));
            } finally {
                made();
            }
        },
        sendWaiting: async (take) => {
            const first = state.sending || isMakingNewChat() ? undefined : take();
            if (!first) return;
            const made = startMaking();
            set({ sending: true, opening: first.text, error: null, errorDetail: undefined });
            try {
                const session = await deps.createSession();
                // The first PC's line, this message included, is kept for it.
                if (!session) {
                    set({ sending: false, opening: null });
                    return;
                }
                const sending = deps.deliver(session.id, first.text);
                first.handedOver();
                if ((await sending) === false) throw new GaiaError('newChat.firstNotSent');
                // GAIA has it or may have it: the chat settles which, and it never starts another chat.
                first.sent();
                opened(session.id);
            } catch (err) {
                first.failed(err);
                set({ sending: false, opening: null });
            } finally {
                made();
            }
        },
    };
}
