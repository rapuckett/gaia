// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

/** What would leave the PC: a chat's messages, a job (a schedule, a goal), or files being read. */
export type ConsentSubject = 'chat' | 'job' | 'file';

export type Adding = 'file' | 'files' | 'folder';

/** What a job is called where the person started it. */
export type JobKind = 'schedule' | 'goal' | 'automation';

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

/** A chat whose message waits for the answer. */
export interface AskingChat {
    id: string;
    /** Empty while the PC has none. */
    title: string;
}

export interface ConsentAsk {
    /** Asks with the same key share one sheet and one answer. */
    key: string;
    about: ConsentSubject;
    /** For files: what is being added, as far as the phone knows. */
    adding?: Adding;
    /** For files added by their path on the PC. */
    byPath?: boolean;
    /** For such files on an older PC, which sends their images again without asking when they change. */
    rereads?: boolean;
    /** For a document already in the library, read again. */
    again?: boolean;
    /** For a folder added with its subfolders. */
    subfolders?: boolean;
    /** For a chat's message: the chat, and the only one the answer covers. */
    chat?: AskingChat;
    /** Set when `place` only reads the images; says whether everything else is answered on the PC, and whether the message carries documents but no image. */
    forImages?: { answeredHere: boolean; onlyFiles?: boolean };
    /** For a job on a PC whose runs send images off it only to the model picked in its Settings, whatever is answered here: which kind of job. */
    imagesPickedOnly?: JobKind;
    place: Exclude<ModelPlace, { where: 'local' }>;
}

interface ConsentPromptState {
    /** Asked in turn; the first is on screen. */
    asks: readonly ConsentAsk[];
    /** How often the person canceled a question about a chat's message. */
    canceled: number;
    /** Chats whose new message the guard still checks or asks about, once per message. */
    held: readonly string[];
}

export const useCloudConsentPrompt = create<ConsentPromptState>(() => ({ asks: [], canceled: 0, held: [] }));

const waiting = new Map<string, Set<(go: boolean) => void>>();

function close(key: string, go: boolean, canceled = 0): void {
    const answered = waiting.get(key);
    waiting.delete(key);
    useCloudConsentPrompt.setState((s) => ({ asks: s.asks.filter((a) => a.key !== key), canceled: s.canceled + canceled }));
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

/** The question being settled: open, or its yes still being saved. `calls` counts the sends that share it. */
let settling: { key: string; calls: number; done: Promise<void>; end: () => void } | null = null;
let dropped = 0;
let sentByItself: (chat: string) => boolean = () => false;

/** Tells which chats' messages the app is sending without the person having just asked for it. */
export function setSentByItself(is: (chat: string) => boolean): () => void {
    sentByItself = is;
    return () => {
        if (sentByItself === is) sentByItself = () => false;
    };
}

/** Takes the turn to ask, shared only by sends with the same key; null when another question is still being settled. */
export function takeTurn(key: string): (() => void) | null {
    if (settling && !(settling.key === key && waiting.has(key))) return null;
    if (!settling) {
        let end = () => undefined as void;
        const done = new Promise<void>((resolve) => (end = resolve));
        settling = { key, calls: 0, done, end };
    }
    const mine = settling;
    mine.calls++;
    return () => {
        if (--mine.calls > 0) return;
        if (settling === mine) settling = null;
        mine.end();
    };
}

/**
 * Waits until the question ahead is settled. False when this send must not go on: it was abandoned, the app moved to
 * another PC, or the person canceled a message and this chat's is one the app sends by itself, which would only ask at once.
 */
export async function waitTurn(chat?: string, signal?: AbortSignal): Promise<boolean> {
    const { canceled } = useCloudConsentPrompt.getState();
    const before = dropped;
    if (settling && !signal?.aborted) {
        const { done } = settling;
        await new Promise<void>((resolve) => {
            const over = () => {
                signal?.removeEventListener('abort', over);
                resolve();
            };
            signal?.addEventListener('abort', over);
            void done.then(over);
        });
    }
    if (signal?.aborted || dropped !== before) return false;
    return chat === undefined || canceled === useCloudConsentPrompt.getState().canceled || !sentByItself(chat);
}

/** The person's answer to the sheet on screen. */
export function answerConsent(key: string, go: boolean): void {
    const aboutChat = useCloudConsentPrompt.getState().asks.some((a) => a.key === key && a.chat);
    close(key, go, !go && aboutChat ? 1 : 0);
}

/** The app moved to another PC: nothing asked for the last one goes out. */
export function cancelConsentAsks(): void {
    dropped++;
    for (const key of [...waiting.keys()]) close(key, false);
}

/** Marks a chat's new message as waiting on the guard, until the returned function is called. */
export function holdForConsent(sessionId: string): () => void {
    useCloudConsentPrompt.setState((s) => ({ held: [...s.held, sessionId] }));
    return () =>
        useCloudConsentPrompt.setState((s) => {
            const at = s.held.indexOf(sessionId);
            return { held: s.held.filter((_, i) => i !== at) };
        });
}

/** A new message of this chat hasn't left the phone, so it has no turn on the PC yet: the guard is still checking or asking. */
export const isHeldForConsent = (sessionId: string): boolean => useCloudConsentPrompt.getState().held.includes(sessionId);
