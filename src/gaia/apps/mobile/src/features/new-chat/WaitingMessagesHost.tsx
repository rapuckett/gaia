// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { needsOutcome, nextToSend } from '@webui/utils/messageQueue';
import { usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { isStarting, useChatActions, useGaiaClient, useSessions, useSystemStatus } from '@/data';
import { useChatRecovery } from '@/features/chat/useChatRecovery';
import { useComposerQueue } from '@/features/composer';
import { NEW_CHAT, takeFirst, useComposerQueueStore, wasDeclined } from '@/features/composer/composerQueue';
import { carryCursorTo } from '@/features/composer/keepKeyboard';
import { useNewChatLine } from '@/features/composer/newChatLine';
import { activeChatId, isStartPage, liveTurnsKey, openChat } from '@/features/nav/navigation';
import { useReachToSend } from '@/features/setup/gateReach';
import { useT } from '@/i18n/useT';
import { useComparisonStore } from '@/state/answerComparison';
import { useChatStreamStore } from '@/state/chatStreams';
import { useChatStatus } from '@/state/chatStreamSelectors';
import { useChatAlertBannerStore } from '@/state/chatAlertBanner';
import { setSentByItself, useCloudConsentPrompt } from '@/state/cloudConsentPrompt';
import { useUndecidedSends, useUndecidedStore } from '@/state/undecidedSends';

import { useNewChatSender } from './useNewChatSender';
import { useFirstSend } from './useNewChat';

/**
 * Sends the messages waiting in chats that aren't on screen, one chat after another, whatever screen is open: the
 * drawer freezes the covered ones. The open chat, or start page, sends its own. Mount once, inside the setup gate.
 */
export function WaitingMessagesHost() {
    const client = useGaiaClient();
    const pathname = usePathname();
    const reach = useReachToSend();
    const { data: status, dataUpdatedAt } = useSystemStatus();
    // Under the start screen nothing is known of the PC yet, whatever an earlier read said. A gallery scene's messages are made up.
    const pcReady = !pathname.startsWith('/dev/') && client !== null && reach === 'answered' && !!status && !isStarting(status);

    const byChat = useComposerQueueStore((s) => s.byChat);
    const returning = useComposerQueueStore((s) => s.returning);
    const retrying = useComposerQueueStore((s) => s.busy);
    const undecided = useUndecidedStore((s) => s.byChat);
    const turnsKey = useChatStreamStore((s) => liveTurnsKey(s.turns));
    const turns = useMemo(() => new Map(JSON.parse(turnsKey) as [string, boolean][]), [turnsKey]);

    useNotSentNotice(pathname);

    const open = activeChatId(pathname);
    const onScreen = isStartPage(pathname) ? NEW_CHAT : open;
    // One Cancel ends the round: what else waits would only ask again at once. It goes when its chat is opened, or once the PC answers anew.
    const canceled = useCloudConsentPrompt((s) => s.canceled);
    const [round, setRound] = useState<{ canceled: number; pcReady: boolean; stopped: readonly string[] }>({ canceled, pcReady, stopped: [] });
    const waitedAtCancel = () => Object.keys(byChat).filter((chat) => !turns.has(chat) && byChat[chat]!.some((m) => m.state !== 'failed'));
    const stopped = (round.canceled !== canceled ? waitedAtCancel() : round.pcReady !== pcReady ? [] : round.stopped).filter((chat) => chat !== onScreen);
    if (round.canceled !== canceled || round.pcReady !== pcReady || round.stopped.length !== stopped.length) setRound({ canceled, pcReady, stopped });

    const [followed, setFollowed] = useState<readonly string[]>([]);
    useWaitingNewChat(pcReady && !stopped.includes(NEW_CHAT), pathname, useCallback((chat: string) => setFollowed((chats) => (chats.includes(chat) ? chats : [...chats, chat])), []));

    const going = (chat: string) => turns.has(chat) || (byChat[chat] ?? []).some((m) => m.state === 'starting');
    const waits = (chat: string) => {
        const items = byChat[chat] ?? [];
        return !stopped.includes(chat) && !(returning ?? []).includes(chat) && (nextToSend(items) !== undefined || needsOutcome(items));
    };
    // Dropped only between messages: letting go of a send halfway would leave it undecided.
    const kept = followed.filter((chat) => going(chat) || (chat !== open && waits(chat)));
    const asking = useCloudConsentPrompt((s) => s.held);
    // A chat that waits for the person, or that the PC is busy with, holds up no other; one whose cloud question is open does, so they ask in turn.
    const stuck = (chat: string) => turns.get(chat) === true || (retrying ?? []).includes(chat) || ((undecided[chat] ?? []).length > 0 && !asking.includes(chat));
    const making = useNewChatLine((s) => s.making.length > 0);
    const free = pcReady && !making && kept.every(stuck);
    const next = free ? Object.keys(byChat).find((chat) => chat !== NEW_CHAT && chat !== open && !kept.includes(chat) && waits(chat)) : undefined;
    const wanted = next ? [...kept, next] : kept;
    if (wanted.join() !== followed.join()) setFollowed(wanted);

    // After a Cancel, one of these waiting behind that question stays Not sent instead of asking next.
    const onStartPage = isStartPage(pathname);
    useEffect(() => setSentByItself((chat) => chat !== open && (!onStartPage || followed.includes(chat))), [open, onStartPage, followed]);

    return followed.map((chat) => <ChatSender key={chat} chat={chat} pcReady={pcReady && chat !== open && !stopped.includes(chat)} answeredAt={dataUpdatedAt} />);
}

/** Says "Not sent" on the screen the person is on when they cancel a message of a chat that isn't. */
function useNotSentNotice(pathname: string): void {
    const t = useT();
    const sessions = useSessions().data?.sessions;
    const live = useRef({ t, pathname, sessions });
    useEffect(() => {
        live.current = { t, pathname, sessions };
    });
    useEffect(
        () =>
            useComposerQueueStore.subscribe((state, prev) => {
                if (state.byChat === prev.byChat) return;
                const chat = Object.keys(state.byChat).find((id) => {
                    const before = new Set((prev.byChat[id] ?? []).filter(wasDeclined).map((m) => m.id));
                    return state.byChat[id] !== prev.byChat[id] && state.byChat[id]!.some((m) => wasDeclined(m) && !before.has(m.id));
                });
                if (chat === undefined) return;
                const now = live.current;
                const title = now.t('queue.notSentBare');
                // Its chat shows the message under that line.
                if (chat === (isStartPage(now.pathname) ? NEW_CHAT : activeChatId(now.pathname))) return AccessibilityInfo.announceForAccessibility(title);
                const message = chat === NEW_CHAT ? now.t('mobileApp.cloudConsent.jobStopped') : now.sessions?.find((s) => s.id === chat)?.title || now.t('docs.untitledChat');
                useChatAlertBannerStore.getState().show({ sessionId: chat || null, event: 'notSent', tone: 'warning', title, message });
            }),
        [],
    );
}

/** Makes the chat the new-chat line waits for while no start page is on screen to do it. */
function useWaitingNewChat(pcReady: boolean, pathname: string, onMade: (chat: string) => void): void {
    const router = useRouter();
    const { state, sendWaiting, settled } = useFirstSend(useNewChatSender(), '');
    const waiting = useComposerQueueStore((s) => nextToSend(s.byChat[NEW_CHAT] ?? []) !== undefined);
    // A start page left while it makes the chat goes on making it, and what waits may follow into that one.
    const making = useNewChatLine((s) => s.making.length > 0);
    const onPage = isStartPage(pathname);
    useEffect(() => {
        if (pcReady && waiting && !onPage && !making && !state.sending) void sendWaiting(takeFirst);
    }, [pcReady, waiting, onPage, making, state.sending, sendWaiting]);

    const pageNow = useRef(onPage);
    useEffect(() => {
        pageNow.current = onPage;
    }, [onPage]);
    useEffect(() => {
        if (!state.open) return;
        onMade(state.open);
        // Someone who came back to the start page meanwhile sees where their message went; nobody else is moved.
        if (pageNow.current) {
            carryCursorTo(state.open);
            openChat(router, state.open);
        }
        settled();
    }, [state.open, onMade, router, settled]);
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
