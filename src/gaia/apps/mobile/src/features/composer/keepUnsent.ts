// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';

import { isMessageKey } from '@webui/i18n/registry';
import { restore } from '@webui/utils/messageQueue';

import { useConnectionStore } from '@/state/connection';
import { inDemo } from '@/state/demo';
import { useUndecidedStore, type UndecidedSend } from '@/state/undecidedSends';
import { readUnsent, writeUnsent, type UnsentMessages } from '@/state/unsentMessages';

import { draftWithEdited, NEW_CHAT, useComposerQueueStore, type HeldMessage } from './composerQueue';
import { forgetNewChatLine, useNewChatLine } from './newChatLine';
import { onNewChatChoices, parseNewChatChoices, parseSavedMode, readNewChatChoices, sameChoices, setNewChatChoices, stricterMode } from './newChatChoices';

type ByChat<T> = Record<string, readonly T[]>;

/** The entries worth keeping: a message `starting` in a chat is kept as undecided; the new-chat line (`''`) keeps its own until its chat has it. */
function unsentNow(): UnsentMessages {
    const { byChat, gone } = useUndecidedStore.getState();
    const keep = <T>(all: ByChat<T>, wanted: (item: T, chat: string) => boolean) =>
        Object.fromEntries(
            Object.entries(all)
                .filter(([chat]) => !gone.includes(chat))
                .map(([chat, items]) => [chat, items.filter((item) => wanted(item, chat))] as const)
                .filter(([, items]) => items.length > 0),
        );
    const queue = useComposerQueueStore.getState();
    const held = keep(queue.byChat, (m, chat) => m.state !== 'starting' || (chat === NEW_CHAT && !m.handed));
    return { undecided: keep(byChat, () => true), held, ...(held[NEW_CHAT] && { newChat: readNewChatChoices() }), ...(queue.drafts[NEW_CHAT] && { box: queue.drafts[NEW_CHAT], boxMode: useNewChatLine.getState().returnedMode }) };
}

const isReplaceFrom = (v: unknown) => v === undefined || typeof v === 'number';

function isUndecided(v: unknown): v is UndecidedSend {
    const s = v as Partial<UndecidedSend> | null;
    return !!s && typeof s.id === 'number' && typeof s.text === 'string' && typeof s.at === 'string' && (s.known === null || Array.isArray(s.known)) && (s.fresh === undefined || typeof s.fresh === 'boolean') && isReplaceFrom(s.replaceFrom);
}

function undecidedFrom(saved: Record<string, unknown>): ByChat<UndecidedSend> {
    return Object.fromEntries(Object.entries(saved).map(([chat, list]) => [chat, Array.isArray(list) ? list.filter(isUndecided) : []]));
}

/** Messages kept from an earlier launch wait for the person: none goes out by itself. */
function heldFrom(saved: Record<string, unknown>): ByChat<HeldMessage> {
    return Object.fromEntries(
        Object.entries(restore(saved)).map(([chat, items]) => [
            chat,
            items.map((m: HeldMessage): HeldMessage => {
                const { failure, replaceFrom, ...rest } = m;
                const asks = replaceFrom !== undefined && isReplaceFrom(replaceFrom) ? { replaceFrom } : {};
                const known = failure && isMessageKey(failure.messageKey) ? { failure } : {};
                return m.state === 'queued' ? { id: m.id, text: m.text, state: 'failed', ...asks } : { ...rest, ...known, ...asks, kept: true };
            }),
        ]),
    );
}

function joined<T>(kept: ByChat<T>, now: ByChat<T>): Record<string, T[]> {
    const chats = new Set([...Object.keys(kept), ...Object.keys(now)]);
    return Object.fromEntries([...chats].map((chat) => [chat, [...(kept[chat] ?? []), ...(now[chat] ?? [])]]));
}

/**
 * The new-chat line comes back only with the choices it was written under. Without them, or when messages written since
 * launch have others, its texts go to the box, with the mode they were written in: sent from there, they get what the page shows.
 */
function bringBack(saved: UnsentMessages): void {
    const { [NEW_CHAT]: line = [], ...chats } = heldFrom(saved.held);
    const written = (useComposerQueueStore.getState().byChat[NEW_CHAT] ?? []).length > 0;
    const choices = parseNewChatChoices(saved.newChat);
    const fits = choices !== null && (!written || sameChoices(choices, readNewChatChoices()));
    if (line.length && fits) setNewChatChoices(choices);
    // Written in this mode, or in one an older app didn't keep or this one doesn't know, which counts as Ask.
    const modes = [...(saved.box ? [parseSavedMode(saved.boxMode) ?? 'ask'] : []), ...(line.length && !fits ? [choices?.mode ?? 'ask'] : [])];
    if (modes.length) useNewChatLine.setState({ returnedMode: modes.reduce(stricterMode) });
    const box = [saved.box, ...(fits ? [] : line.map((m) => m.text))].filter(Boolean).join('\n\n');
    useComposerQueueStore.setState((s) => ({
        byChat: joined(fits ? { ...chats, [NEW_CHAT]: line } : chats, s.byChat),
        ...(box && { drafts: { ...s.drafts, [NEW_CHAT]: draftWithEdited(box, s.drafts[NEW_CHAT] ?? '') } }),
    }));
}

/** Keeps each PC's unsent messages on the phone: brings back those of the PC in use, now and whenever it changes. Returns the stop. */
export function keepUnsent(): () => void {
    let pcId: string | undefined;
    let ready = false;
    let saving = false;

    const save = () => {
        if (!ready || saving) return;
        saving = true;
        queueMicrotask(() => {
            saving = false;
            if (ready && pcId) writeUnsent(pcId, unsentNow());
        });
    };

    const open = (next: string | undefined) => {
        pcId = next;
        ready = false;
        useUndecidedStore.setState({ byChat: {}, gone: [] });
        useComposerQueueStore.setState((s) => ({ byChat: {}, drafts: { ...s.drafts, [NEW_CHAT]: '' } }));
        setNewChatChoices();
        forgetNewChatLine();
        if (!next) return;
        void readUnsent(next).then((saved) => {
            if (pcId !== next) return;
            // Anything sent while this was being read stays, after what was kept.
            useUndecidedStore.setState((s) => ({ byChat: joined(undecidedFrom(saved.undecided), s.byChat) }));
            bringBack(saved);
            ready = true;
            save();
        });
    };

    // A PC connected during the demo is opened once the demo is over, when the app mounts again.
    const pcInUse = () => (inDemo() ? undefined : useConnectionStore.getState().connection?.pcId);
    open(pcInUse());
    const stops = [
        useConnectionStore.subscribe(() => {
            const next = pcInUse();
            if (next !== pcId) open(next);
        }),
        useUndecidedStore.subscribe(save),
        useComposerQueueStore.subscribe((s, prev) => {
            if (s.byChat !== prev.byChat || s.drafts[NEW_CHAT] !== prev.drafts[NEW_CHAT]) save();
        }),
        onNewChatChoices(save),
    ];
    return () => {
        ready = false;
        pcId = undefined;
        stops.forEach((stop) => stop());
    };
}

/** Runs `keepUnsent` for the app's life. */
export function useKeepUnsent(): void {
    useEffect(() => keepUnsent(), []);
}
