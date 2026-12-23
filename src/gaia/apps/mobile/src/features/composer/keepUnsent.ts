// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useEffect } from 'react';

import { isMessageKey } from '@webui/i18n/registry';
import { restore } from '@webui/utils/messageQueue';

import { useConnectionStore } from '@/state/connection';
import { useUndecidedStore, type UndecidedSend } from '@/state/undecidedSends';
import { readUnsent, writeUnsent, type UnsentMessages } from '@/state/unsentMessages';

import { useComposerQueueStore, type HeldMessage } from './composerQueue';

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
    return { undecided: keep(byChat, () => true), held: keep(useComposerQueueStore.getState().byChat, (m, chat) => m.state !== 'starting' || (!chat && !m.handed)) };
}

const isReplaceFrom = (v: unknown) => v === undefined || typeof v === 'number';

function isUndecided(v: unknown): v is UndecidedSend {
    const s = v as Partial<UndecidedSend> | null;
    return !!s && typeof s.id === 'number' && typeof s.text === 'string' && typeof s.at === 'string' && (s.known === null || Array.isArray(s.known)) && isReplaceFrom(s.replaceFrom);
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
        useComposerQueueStore.setState({ byChat: {} });
        if (!next) return;
        void readUnsent(next).then((saved) => {
            if (pcId !== next) return;
            // Anything sent while this was being read stays, after what was kept.
            useUndecidedStore.setState((s) => ({ byChat: joined(undecidedFrom(saved.undecided), s.byChat) }));
            useComposerQueueStore.setState((s) => ({ byChat: joined(heldFrom(saved.held), s.byChat) }));
            ready = true;
            save();
        });
    };

    open(useConnectionStore.getState().connection?.pcId);
    const stops = [
        useConnectionStore.subscribe(({ connection }) => {
            if (connection?.pcId !== pcId) open(connection?.pcId);
        }),
        useUndecidedStore.subscribe(save),
        useComposerQueueStore.subscribe((s, prev) => {
            if (s.byChat !== prev.byChat) save();
        }),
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
