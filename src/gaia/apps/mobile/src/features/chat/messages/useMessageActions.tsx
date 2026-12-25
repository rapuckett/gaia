// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import type { Message } from '@/api/client.types';
import { GaiaConfigError, GaiaError } from '@/api/errors';
import { isErrorContent } from '@webui/utils/answerErrors.core';
import { resendStart } from '@webui/utils/chatStream';
import { answersRunningReply } from '@webui/utils/replyTarget.core';
import { canRegenerate } from '@webui/utils/turnEnding.core';

import { hasUnseenAfter, queryKeys, useGaiaClient } from '@/data';
import { describeError, describeHttpFailure, useT } from '@/i18n/useT';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { ActionSheet, Button, Notice, Sheet, Stack, Text, type SheetAction } from '@/ui';
import { Copy, Pencil, RefreshCw, Shuffle, Trash2 } from '@/ui/icons';

import { Presence } from '@/ui/motion';

import { RetrySheet } from '../compare/RetrySheet';
import { useAnswerComparison } from '../compare/useAnswerComparison';
import { useMessageActionsContext } from './MessageActionsContext';
import { MessageEditor } from './MessageEditor';
import { formatFullTimestamp } from './time';

const COPIED_MS = 2000;
const REPLYING_HINT_MS = 5000;

/** Where a message sits in its chat, so Resend and Edit can say what else goes. */
export interface MessageContext {
    /** Messages from the next question on; Resend and Edit remove them. */
    laterTurns: number;
    /** The newest message in the chat. */
    latest?: boolean;
}

/** What a bubble starts with open; for the dev gallery. */
export type StartOpen = 'actions' | 'delete' | 'edit' | 'drop';

const ALONE: MessageContext = { laterTurns: 0 };
const NO_ACTIONS: SheetAction[] = [];

export interface MessageActions {
    copy(): void;
    copied: boolean;
    /** The sheets, closed until opened; render once beside the bubble. */
    sheet: ReactNode;
    openSheet(): void;
    /** Spread onto the Pressable that long-press opens the sheet from. */
    a11y: {
        accessibilityActions: readonly { name: string; label: string }[];
        onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => void;
    };
    /** Try again on the latest finished answer; null when it isn't offered. */
    regenerate: (() => void) | null;
    /** The edit box, shown in place of the text while the message is being edited. */
    editor: ReactNode;
    /** Shown when an action failed. */
    notice: ReactNode;
    /** Why Delete or Resend waits while a reply runs; fades out by itself. */
    replyingLine: ReactNode;
}

// Try again is the turn tail's button. `extra` goes before Copy (a reply's Read aloud), `afterCopy` after it.
export function useMessageActions(
    message: Message,
    copyText: string,
    context: MessageContext = ALONE,
    startOpen?: StartOpen,
    extra: SheetAction[] = NO_ACTIONS,
    afterCopy: SheetAction[] = NO_ACTIONS,
): MessageActions {
    const t = useT();
    const pc = useNeedsPc();
    const client = useGaiaClient();
    const queryClient = useQueryClient();
    const { send, retry, busy, readOnly, loading } = useMessageActionsContext();
    const { comparison, retryWith } = useAnswerComparison(message.session_id);
    const [retryOpen, setRetryOpen] = useState(false);
    const [open, setOpen] = useState(startOpen === 'actions');
    const [copied, setCopied] = useState(false);
    const [failure, setFailure] = useState<{ text: string; detail?: string } | null>(null);
    const [editing, setEditing] = useState(startOpen === 'edit');
    const [sending, setSending] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(startOpen === 'delete');
    const [drop, setDrop] = useState<string | null>(startOpen === 'drop' ? message.content : null);
    const [replyingHint, setReplyingHint] = useState<'delete' | 'resend' | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current);
            if (hintTimer.current) clearTimeout(hintTimer.current);
        },
        [],
    );
    const showReplyingHint = (which: 'delete' | 'resend') => {
        setReplyingHint(which);
        if (hintTimer.current) clearTimeout(hintTimer.current);
        hintTimer.current = setTimeout(() => setReplyingHint(null), REPLYING_HINT_MS);
    };

    const copy = useCallback(() => {
        Clipboard.setStringAsync(copyText).then(
            () => {
                setFailure(null);
                setCopied(true);
                if (timer.current) clearTimeout(timer.current);
                timer.current = setTimeout(() => setCopied(false), COPIED_MS);
            },
            (error: unknown) => setFailure({ text: describeError(error, t) }),
        );
    }, [copyText, t]);

    // A message still showing under a temporary id isn't on the PC yet.
    const saved = message.id > 0;
    const sessionId = message.session_id;

    // Deletes this message, or, given `text`, asks it again: this message and what follows stay until the new answer is in.
    const removeFrom = async (text?: string): Promise<boolean> => {
        setFailure(null);
        try {
            if (!client) throw new GaiaConfigError('mobileApp.error.noConnection');
            if (text === undefined) {
                await client.deleteMessage(sessionId, message.id);
                void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
                await queryClient.invalidateQueries({ queryKey: queryKeys.messages(sessionId) });
                return true;
            }
            if (loading) throw new GaiaError('mobileApp.chat.stillLoading');
            const { messages } = await client.getMessages(sessionId);
            const from = resendStart(messages, messages.find((m) => m.id === message.id) ?? message).id;
            if (hasUnseenAfter(queryClient, sessionId, messages, from)) throw new GaiaError('chatError.resendStale');
            send(text, from);
            return true;
        } catch (error) {
            setFailure(describeHttpFailure(error, t));
            void queryClient.invalidateQueries({ queryKey: queryKeys.messages(sessionId) });
            return false;
        }
    };

    // Sending an earlier question again drops what came after it, so ask first.
    const sendAgain = async (text: string) => {
        setSending(true);
        const sent = await removeFrom(text);
        setSending(false);
        if (sent) setEditing(false);
    };
    const askThenSend = (text: string) => {
        if (context.laterTurns > 0) setDrop(text);
        else void sendAgain(text);
    };

    const openSheet = () => setOpen(true);
    const canChange = saved && !busy;
    const isUser = message.role === 'user';
    // Like the desktop, every message keeps Delete, Resend and Edit while a reply runs; Delete and Resend say to wait.
    const waiting = isUser && answersRunningReply(busy, !!context.latest);
    const present = saved || waiting;
    if (!busy && replyingHint !== null) setReplyingHint(null);
    const canRetry = !isUser && canChange && !readOnly && !!context.latest && !comparison && message.failed !== true && !isErrorContent(message.content);
    const regenerable =
        !!retry && saved && canRegenerate(message, { latest: !!context.latest, busy, comparing: !!comparison, retiredAgent: !!readOnly });
    const regenerate = regenerable
        ? () => {
              setFailure(null);
              retry(message.id).catch((error: unknown) => setFailure(describeHttpFailure(error, t)));
          }
        : null;
    const actions: SheetAction[] = [
        ...(isUser && present && !readOnly ? [{ label: t('msg.edit'), icon: Pencil, onPress: () => setEditing(true) }] : []),
        ...(isUser && present && !readOnly
            ? [{ label: t('msg.resend'), icon: RefreshCw, onPress: () => (busy ? showReplyingHint('resend') : askThenSend(message.content)) }]
            : []),
        ...extra,
        ...(canRetry ? [{ label: t('retry.button'), icon: Shuffle, onPress: () => setRetryOpen(true) }] : []),
        ...(copyText ? [{ label: t('msg.copy'), icon: Copy, onPress: copy }] : []),
        ...afterCopy,
        ...(present
            ? [{ label: t('msg.delete'), icon: Trash2, destructive: true, onPress: () => (busy ? showReplyingHint('delete') : setConfirmDelete(true)) }]
            : []),
    ];

    // Each language half formats its own date, so the bracketed English isn't an Arabic date.
    const title = Number.isNaN(new Date(message.created_at).getTime())
        ? undefined
        : t.compose((say, code) =>
              say(message.role === 'user' ? 'msg.sent' : 'msg.replied', { time: formatFullTimestamp(message.created_at, t, code) }),
          );

    const confirm = (heading: string, detail: string | null, go: string, onGo: () => void, onClose: () => void, destructive = false) => (
        <Sheet open onClose={onClose} title={heading}>
            <Stack gap="md">
                {detail ? <Text role="body">{detail}</Text> : null}
                <Button locked={pc} label={go} variant={destructive ? 'danger' : 'primary'} full onPress={() => { onClose(); onGo(); }} />
                <Button label={t('msg.editCancel')} variant="secondary" full onPress={onClose} />
            </Stack>
        </Sheet>
    );

    return {
        copy,
        copied,
        openSheet,
        regenerate,
        a11y: {
            accessibilityActions: [{ name: 'activate', label: t('msg.actions') }],
            onAccessibilityAction: (event) => {
                if (event.nativeEvent.actionName === 'activate') openSheet();
            },
        },
        sheet: (
            <>
                <ActionSheet open={open} onClose={() => setOpen(false)} actions={actions} title={title} />
                {canRetry ? (
                    <RetrySheet
                        open={retryOpen}
                        onClose={() => setRetryOpen(false)}
                        answeredBy={message.stats?.model}
                        onPick={(model) => retryWith(message, model)}
                    />
                ) : null}
                {confirmDelete
                    ? confirm(
                          t('mobileApp.msg.deleteTitle'),
                          null,
                          t('msg.delete'),
                          () => void removeFrom(),
                          () => setConfirmDelete(false),
                          true,
                      )
                    : null}
                {drop !== null
                    ? confirm(
                          t.plural('msg.dropLater', context.laterTurns),
                          null,
                          t('msg.dropLaterGo'),
                          () => void sendAgain(drop),
                          () => setDrop(null),
                      )
                    : null}
            </>
        ),
        editor: editing ? (
            <MessageEditor
                original={message.content}
                onSend={(text) => (busy ? showReplyingHint('resend') : askThenSend(text))}
                onCancel={() => setEditing(false)}
                disabled={sending}
            />
        ) : null,
        notice: failure ? <Notice tone="danger" message={failure.text} detail={failure.detail} /> : null,
        replyingLine: (
            <Presence show={busy && replyingHint !== null}>
                <Notice tone="info" message={t(replyingHint === 'resend' ? 'msg.resendWhileReplying' : 'msg.deleteWhileReplying')} testID="reply-hint" />
            </Presence>
        ),
    };
}
