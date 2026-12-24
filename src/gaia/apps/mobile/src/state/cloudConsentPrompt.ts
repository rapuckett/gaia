// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

/** What would leave the PC: a chat's messages, a job (a schedule, a goal), or files being read. */
export type ConsentSubject = 'chat' | 'job' | 'file';

export type Adding = 'file' | 'files' | 'folder';

/** Where a provider the person added has its server, as the PC reads it from the address; null for a built-in provider, and for an added one whose address is a name. */
export type ProviderNetwork = 'this_pc' | 'local_network' | 'internet' | null;

/** Where the PC says a model runs; `unknown` when it can't tell. */
export type ModelPlace =
    | { where: 'local' }
    | { where: 'cloud'; provider: string | null; name: string | null; model: string | null; network: ProviderNetwork }
    | { where: 'unknown' };

/** The person's own server, on the PC itself or on their network, which is no cloud. */
export const isOwnServer = (network: ProviderNetwork): network is 'this_pc' | 'local_network' => network === 'this_pc' || network === 'local_network';

/** The cloud providers GAIA knows itself; the PC refuses these ids for one the person adds (`RESERVED_IDS`). */
const BUILT_IN: ReadonlySet<string> = new Set(['fireworks', 'amd', 'claude', 'anthropic', 'openai']);

/** A server the person added whose place the PC can't say: it may even be on the PC. */
export const isUnplacedServer = (place: { provider: string | null; network: ProviderNetwork }): boolean =>
    place.network === null && !!place.provider && !BUILT_IN.has(place.provider);

export interface ConsentAsk {
    /** Asks with the same key share one sheet and one answer. */
    key: string;
    about: ConsentSubject;
    /** For files: what is being added, as far as the phone knows. */
    adding?: Adding;
    place: Exclude<ModelPlace, { where: 'local' }>;
}

interface ConsentPromptState {
    /** Asked in turn; the first is on screen. */
    asks: readonly ConsentAsk[];
}

export const useCloudConsentPrompt = create<ConsentPromptState>(() => ({ asks: [] }));

const waiting = new Map<string, Set<(go: boolean) => void>>();

function close(key: string, go: boolean): void {
    const answered = waiting.get(key);
    waiting.delete(key);
    useCloudConsentPrompt.setState((s) => ({ asks: s.asks.filter((a) => a.key !== key) }));
    for (const resolve of answered ?? []) resolve(go);
}

/** Asks the person; false when they cancel, or when `signal` ends the send that wanted to know. */
export function askConsent(ask: ConsentAsk, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
        const answer = (go: boolean) => {
            signal?.removeEventListener('abort', gone);
            resolve(go);
        };
        const gone = () => {
            const waiters = waiting.get(ask.key);
            waiters?.delete(answer);
            answer(false);
            if (waiters?.size === 0) close(ask.key, false);
        };
        signal?.addEventListener('abort', gone);
        const waiters = waiting.get(ask.key);
        if (waiters) {
            waiters.add(answer);
            return;
        }
        waiting.set(ask.key, new Set([answer]));
        useCloudConsentPrompt.setState((s) => ({ asks: [...s.asks, ask] }));
    });
}

/** The person's answer to the sheet on screen. */
export function answerConsent(key: string, go: boolean): void {
    close(key, go);
}

/** The app moved to another PC: nothing asked for the last one goes out. */
export function cancelConsentAsks(): void {
    for (const key of [...waiting.keys()]) close(key, false);
}

const held = new Map<string, number>();

/** Marks a chat's new message as waiting on the guard, until the returned function is called. */
export function holdForConsent(sessionId: string): () => void {
    held.set(sessionId, (held.get(sessionId) ?? 0) + 1);
    return () => {
        const left = (held.get(sessionId) ?? 1) - 1;
        if (left > 0) held.set(sessionId, left);
        else held.delete(sessionId);
    };
}

/** A new message of this chat hasn't left the phone, so it has no turn on the PC yet: the guard is still checking or asking. */
export const isHeldForConsent = (sessionId: string): boolean => held.has(sessionId);
