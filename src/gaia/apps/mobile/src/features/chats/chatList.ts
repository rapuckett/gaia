// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { pluralKey, type MessageKey } from '@webui/i18n/registry';
import type { Translate } from '@webui/i18n/translator';
import { placeInLine } from '@webui/utils/chatAlerts.core';
import { MAX_SESSION_TITLE_CHARS } from '@webui/utils/constants';
import {
    groupSessionsForList,
    sessionRowStatus,
    type ListGroup,
    type LiveRuns,
    type RowStatus,
} from '@webui/utils/sessionGrouping';

import { foldText } from '@webui/utils/chatSearch';

import type { RingStatus } from '@/ui';
import { GaiaError } from '@/api/errors';
import { describeErrorWith, serverText } from '@/i18n/useT';
import type { Session, SessionSearchResult } from '@/api/client.types';

export type { LiveRuns, RowStatus };

export const NO_LIVE_RUNS: LiveRuns = { running: [], queued: [], awaiting: {}, prompting: [] };

export interface QueuedMessage {
    state: string;
}

export type StatusTone = 'idle' | 'running' | 'attention' | 'error' | 'success';

const STATUS_TITLE: Record<RowStatus, MessageKey> = {
    running: 'row.status.running',
    queued: 'row.status.queued',
    waiting: 'row.status.waiting',
    done: 'row.status.done',
    stopped: 'row.status.stopped',
    failed: 'row.status.failed',
};

const STATUS_TONE: Record<RowStatus, StatusTone> = {
    running: 'running',
    queued: 'idle',
    waiting: 'attention',
    done: 'success',
    stopped: 'idle',
    failed: 'error',
};

/** The web sidebar's ring for each row status. */
export const RING: Record<RowStatus, RingStatus> = {
    running: 'working',
    queued: 'queued',
    waiting: 'needs',
    done: 'ready',
    stopped: 'stopped',
    failed: 'failed',
};

export interface ChatRow {
    id: string;
    title: string;
    active: boolean;
    unread: boolean;
    /** The dot to show; a finished or stopped turn shows none once read. */
    dot: RowStatus | null;
    /** 1-based place in line for the GPU while queued; 0 otherwise. */
    place: number;
    private: boolean;
    pinned: boolean;
    unsent: number;
    failed: number;
    /** The status word's key ("Has a question" for a chat that asks one, "Waiting" for one in line); null while quiet. */
    word: MessageKey | null;
    /** The chat's icon name and hue as the server named them; absent shows the neutral icon. */
    icon?: string;
    iconHue?: string;
    /** The user picked the icon; the picker then offers "Let GAIA pick". */
    iconCustom?: boolean;
}

export interface ChatSection {
    key: ListGroup['label'];
    titleKey: MessageKey;
    data: ChatRow[];
}

export interface ChatListInput {
    sessions: readonly Session[];
    activeId?: string | null;
    live?: LiveRuns;
    /** Per-chat messages typed but not yet sent (the composer's queue). */
    queues?: Readonly<Record<string, readonly QueuedMessage[]>>;
    now?: Date;
    /** Include eval and scheduled runs, which the list hides by default. */
    showAutomated?: boolean;
}

export function buildChatSections({
    sessions,
    activeId = null,
    live = NO_LIVE_RUNS,
    queues = {},
    now,
    showAutomated,
}: ChatListInput): ChatSection[] {
    return groupSessionsForList([...sessions], live, { now, showAutomated }).map((group) => ({
        key: group.label,
        titleKey: group.label,
        data: group.sessions.map((s): ChatRow => {
            const active = s.id === activeId;
            const unread = !!s.unread && !active;
            const status = sessionRowStatus(s, live);
            const queue = queues[s.id] ?? [];
            const dot = (status === 'done' || status === 'stopped') && !unread ? null : status;
            return {
                id: s.id,
                title: s.title,
                active,
                unread,
                dot,
                word: dot === 'queued' ? 'row.status.inLine' : dot ? (dot === 'waiting' && live.awaiting[s.id] === 'question' ? 'row.status.question' : STATUS_TITLE[dot]) : null,
                icon: s.icon,
                iconHue: s.icon_hue,
                iconCustom: !!s.icon_is_custom,
                place: live.queued.indexOf(s.id) + 1,
                private: !!s.private,
                pinned: !!s.pinned,
                unsent: queue.length,
                failed: queue.filter((m) => m.state === 'failed').length,
            };
        }),
    }));
}

/** Milliseconds from `now` to the next local midnight (at least 1, so a timer never spins). */
export function msUntilNextMidnight(now: Date): number {
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return Math.max(1, next.getTime() - now.getTime());
}

export type ChatListState = 'loading' | 'error' | 'empty' | 'list';

export function chatListState(query: { isPending: boolean; isError: boolean }, sections: readonly ChatSection[]): ChatListState {
    if (query.isError) return 'error';
    if (query.isPending) return 'loading';
    return sections.length === 0 ? 'empty' : 'list';
}

export function statusTone(dot: RowStatus): StatusTone {
    return STATUS_TONE[dot];
}

export interface RowText {
    /** The dot's accessible text, with the place in line when queued. */
    status: string | null;
    /** "2nd in line · 1 not sent"; null when there is nothing to say. */
    note: string | null;
    noteFailed: boolean;
    aria: string;
}

/** A chat's place in line for the GPU: "Next in line", then "2nd in line". */
export function placeText(place: number, t: Translate): string | null {
    return place === 1 ? t('row.nextInLine') : place > 1 ? placeInLine(t, 'row.queuePlace', place) : null;
}

export function rowText(row: ChatRow, t: Translate): RowText {
    const place = placeText(row.place, t);
    const status = row.dot ? [t(STATUS_TITLE[row.dot]), place].filter(Boolean).join(', ') : null;
    const waiting = row.failed > 0 ? t.plural('row.notSent', row.failed) : row.unsent > 0 ? t.plural('row.toSend', row.unsent) : null;
    const note = [place, waiting].filter(Boolean).join(' · ') || null;
    const aria = [row.title, status, waiting, row.unread ? t('row.unread') : null].filter(Boolean).join(', ');
    return { status, note, noteFailed: row.failed > 0, aria };
}

/** "Delete? Tap again" for the second tap, as one sentence so the Arabic carries one English gloss. */
export function deleteConfirmLabel(row: Pick<ChatRow, 'unsent'>, t: Translate): string {
    return t.compose((say) =>
        say('row.tapAgain', { label: row.unsent > 0 ? say(pluralKey('row.deleteUnsent', row.unsent), { n: row.unsent }) : say('row.deleteConfirm') }),
    );
}

export type RowErrorKind = 'delete' | 'rename' | 'pin' | 'unpin' | 'markRead';

const ROW_ERROR_KEY: Record<Exclude<RowErrorKind, 'markRead'>, MessageKey> = {
    delete: 'sidebar.deleteFailed',
    rename: 'sidebar.renameFailed',
    pin: 'sidebar.pinFailed',
    unpin: 'sidebar.unpinFailed',
};

/** The reason-free sentence for a failed row action, plus the PC's own text for the detail line. */
export function rowFailure(kind: RowErrorKind, error: unknown, t: Translate): { message: string; detail?: string } {
    const message = t(kind === 'markRead' ? 'mobileApp.chats.markReadFailed' : ROW_ERROR_KEY[kind]);
    const detail = serverText(error);
    if (detail && detail !== message) return { message, detail };
    return error instanceof GaiaError ? { message: describeErrorWith(error, t) } : { message };
}

/** Chats whose title holds `query` or whose messages the backend matched, in the list's own order. */
export function searchedSessions(
    sessions: readonly Session[],
    query: string,
    hits: ReadonlyMap<string, SessionSearchResult>,
): Session[] {
    const needle = foldText(query.trim());
    return sessions.filter((s) => foldText(s.title).includes(needle) || hits.has(s.id));
}

export type RowAction = 'rename' | 'changeIcon' | 'pin' | 'unpin' | 'copyId' | 'copyTitle' | 'delete';

/** The "⋯" menu's items, in the web menu's order; a pinned chat offers Unpin. */
export function rowActions(row: Pick<ChatRow, 'pinned'>): RowAction[] {
    return ['rename', 'changeIcon', row.pinned ? 'unpin' : 'pin', 'copyId', 'copyTitle', 'delete'];
}

export interface CopyNotice {
    tone: 'success' | 'danger';
    message: string;
}

/** Copies a chat's id or title and says how it went; a failed copy names why, never silently succeeds. */
export async function copyRowText(
    kind: 'copyId' | 'copyTitle',
    row: Pick<ChatRow, 'id' | 'title'>,
    t: Translate,
    write: (text: string) => Promise<unknown>,
): Promise<CopyNotice> {
    try {
        await write(kind === 'copyId' ? row.id : row.title);
        return { tone: 'success', message: t(kind === 'copyId' ? 'row.sessionIdCopied' : 'row.titleCopied') };
    } catch (e) {
        console.error('Copying the chat to the clipboard failed', e);
        return { tone: 'danger', message: t('row.copyFailed', { error: e instanceof Error ? e.message : String(e) }) };
    }
}

/** What a rename saves: the trimmed, capped title, or null when there is nothing to change. */
export function renamedTitle(draft: string, previous: string): string | null {
    const title = draft.trim().slice(0, MAX_SESSION_TITLE_CHARS).trim();
    return !title || draft === previous || title === previous ? null : title;
}

/** How many chats need the person, are working or wait for the GPU. */
export function runCounts(sections: readonly ChatSection[]): { needs: number; working: number; queued: number } {
    const dots = sections.flatMap((s) => s.data.map((r) => r.dot));
    const count = (dot: RowStatus) => dots.filter((d) => d === dot).length;
    return { needs: count('waiting'), working: count('running'), queued: count('queued') };
}

/** "1 chat needs you, 2 chats working"; null when none is. */
export function runsLabel(counts: ReturnType<typeof runCounts>, t: Translate): string | null {
    const parts = [
        counts.needs && t.plural('sidebar.runs.needsYou', counts.needs),
        counts.working && t.plural('sidebar.runs.working', counts.working),
        counts.queued && t.plural('sidebar.runs.queued', counts.queued),
    ].filter(Boolean);
    return parts.length ? parts.join(', ') : null;
}

export interface RunChip {
    dot: RowStatus;
    /** The whole sentence: "1 chat needs you". */
    label: string;
    /** Where the first chat in this state sits in the list. */
    at: { sectionIndex: number; itemIndex: number; id: string };
}

/** One chip per state with chats, each carrying the place of its first chat. */
export function runChips(sections: readonly ChatSection[], t: Translate): RunChip[] {
    const states: [RowStatus, 'needsYou' | 'working' | 'queued'][] = [
        ['waiting', 'needsYou'],
        ['running', 'working'],
        ['queued', 'queued'],
    ];
    return states.flatMap(([dot, key]) => {
        const n = sections.reduce((sum, sec) => sum + sec.data.filter((r) => r.dot === dot).length, 0);
        const sectionIndex = sections.findIndex((sec) => sec.data.some((r) => r.dot === dot));
        if (!n || sectionIndex < 0) return [];
        const itemIndex = sections[sectionIndex].data.findIndex((r) => r.dot === dot);
        return [{ dot, label: t.plural(`sidebar.runs.${key}`, n), at: { sectionIndex, itemIndex, id: sections[sectionIndex].data[itemIndex].id } }];
    });
}
