// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { needsOutcome, nextToSend } from '@webui/utils/messageQueue';
import { usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isStarting, useChatActions, useGaiaClient, useSystemStatus } from '@/data';
import { useChatRecovery } from '@/features/chat/useChatRecovery';
import { useComposerQueue } from '@/features/composer';
import { NEW_CHAT, takeFirst, useComposerQueueStore } from '@/features/composer/composerQueue';
import { useNewChatLine } from '@/features/composer/newChatLine';
import { activeChatId, liveTurnsKey, openChat } from '@/features/nav/navigation';
import { useGateReach } from '@/features/setup/gateReach';
import { useComparisonStore } from '@/state/answerComparison';
import { useChatStreamStore } from '@/state/chatStreams';
import { useChatStatus } from '@/state/chatStreamSelectors';
import { usePcReach } from '@/state/pcReach';
import { useUndecidedSends, useUndecidedStore } from '@/state/undecidedSends';

import { useNewChatSender } from './useNewChatSender';
import { useFirstSend } from './useNewChat';

const onNewChatPage = (pathname: string) => pathname === '/' || pathname === '/new';

/**
 * Sends the messages waiting in chats that aren't on screen, one chat after another, whatever screen is open: the
 * drawer freezes the covered ones. The open chat, or start page, sends its own. Mount once, inside the setup gate.
 */
export function WaitingMessagesHost() {
    const client = useGaiaClient();
    const pathname = usePathname();
    const gate = useGateReach();
    const reach = usePcReach();
    const { data: status, dataUpdatedAt } = useSystemStatus();
    // Under the start screen nothing is known of the PC yet, whatever an earlier read said. A gallery scene's messages are made up.
    const pcReady = !pathname.startsWith('/dev/') && client !== null && gate === null && reach === 'answered' && !!status && !isStarting(status);

    const byChat = useComposerQueueStore((s) => s.byChat);
    const returning = useComposerQueueStore((s) => s.returning);
    const retrying = useComposerQueueStore((s) => s.busy);
    const undecided = useUndecidedStore((s) => s.byChat);
    const turnsKey = useChatStreamStore((s) => liveTurnsKey(s.turns));
    const turns = useMemo(() => new Map(JSON.parse(turnsKey) as [string, boolean][]), [turnsKey]);

    const [followed, setFollowed] = useState<readonly string[]>([]);
    useWaitingNewChat(pcReady, pathname, useCallback((chat: string) => setFollowed((chats) => (chats.includes(chat) ? chats : [...chats, chat])), []));

    const going = (chat: string) => turns.has(chat) || (byChat[chat] ?? []).some((m) => m.state === 'starting');
    const waits = (chat: string) => {
        const items = byChat[chat] ?? [];
        return !(returning ?? []).includes(chat) && (nextToSend(items) !== undefined || needsOutcome(items));
    };
    const open = activeChatId(pathname);
    // Dropped only between messages: letting go of a send halfway would leave it undecided.
    const kept = followed.filter((chat) => going(chat) || (chat !== open && waits(chat)));
    // A chat that waits for the person, or that the PC is busy with, holds up no other.
    const stuck = (chat: string) => turns.get(chat) === true || (retrying ?? []).includes(chat) || (undecided[chat] ?? []).length > 0;
    const making = useNewChatLine((s) => s.making.length > 0);
    const free = pcReady && !making && kept.every(stuck);
    const next = free ? Object.keys(byChat).find((chat) => chat !== NEW_CHAT && chat !== open && !kept.includes(chat) && waits(chat)) : undefined;
    const wanted = next ? [...kept, next] : kept;
    if (wanted.join() !== followed.join()) setFollowed(wanted);

    return followed.map((chat) => <ChatSender key={chat} chat={chat} pcReady={pcReady && chat !== open} answeredAt={dataUpdatedAt} />);
}

/** Makes the chat the new-chat line waits for while no start page is on screen to do it. */
function useWaitingNewChat(pcReady: boolean, pathname: string, onMade: (chat: string) => void): void {
    const router = useRouter();
    const { state, sendWaiting } = useFirstSend(useNewChatSender(), '');
    const waiting = useComposerQueueStore((s) => nextToSend(s.byChat[NEW_CHAT] ?? []) !== undefined);
    // A start page left while it makes the chat goes on making it, and what waits may follow into that one.
    const making = useNewChatLine((s) => s.making.length > 0);
    const onPage = onNewChatPage(pathname);
    useEffect(() => {
        if (pcReady && waiting && !onPage && !making) void sendWaiting(takeFirst);
    }, [pcReady, waiting, onPage, making, sendWaiting]);

    const pageNow = useRef(onPage);
    useEffect(() => {
        pageNow.current = onPage;
    }, [onPage]);
    useEffect(() => {
        if (!state.open) return;
        onMade(state.open);
        // Someone who came back to the start page meanwhile sees where their message went; nobody else is moved.
        if (pageNow.current) openChat(router, state.open);
    }, [state.open, onMade, router]);
}

/** Follows one chat as its screen would, and sends what waits in it. */
function ChatSender({ chat, pcReady, answeredAt }: { chat: string; pcReady: boolean; answeredAt: number }) {
    useChatActions(chat);
    useChatRecovery(chat, answeredAt);
    const idle = useChatStatus(chat) === 'idle';
    const comparing = useComparisonStore((s) => s.byChat[chat]?.state.status === 'running');
    const undecided = useUndecidedSends(chat).length > 0;
    const { held, flush, returning, busyRetry } = useComposerQueue(chat);
    const ready = pcReady && idle && !comparing && !undecided && !returning && !busyRetry && (nextToSend(held) !== undefined || needsOutcome(held));
    useEffect(() => {
        if (ready) void flush(chat);
    }, [ready, held, flush, chat]);
    return null;
}
