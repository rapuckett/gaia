// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { finalGlyph, replyMood } from '@webui/utils/gaiaEyes';
import { cardsFromSteps } from '@webui/utils/renderCards.core';
import { localizeReplyCut, splitReplyCut } from '@webui/utils/replyCut.core';
import { cleanToolCallContent } from '@webui/utils/toolCallContent';
import { localizeServerDownReply } from '@webui/utils/serverDownReply';
import { SERVER_CANCELLED_TEXT, splitCutOff } from '@webui/utils/turnEnding.core';

import type { Message } from '@/api/client.types';
import { memo, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { useLibraryDocs } from '@/data';
import { useT } from '@/i18n/useT';
import { IconButton, Pressable, Row, Stack, Text, useAppearance } from '@/ui';
import { Check, Copy, Ellipsis, Info, RotateCcw } from '@/ui/icons';

import { ActivityTimeline } from '../activity/ActivityTimeline';
import { AnswerFooter, answerStatsLine } from '../activity/AnswerFooter';
import { savedActivity } from '../activity/savedActivity';
import { AnswerCards } from '../cards/RenderCard';
import { SavedDocumentCards } from '../documents/DocumentCards';
import { LibraryNotices, libraryNoticesOf } from '../LibraryNotices';
import { GrantNote, isAgentNotGranted } from '../GrantNote';
import { CutOffNote, StoppedNote } from '../EndingNotes';
import { Markdown } from '../markdown/Markdown';
import { SavedReplyErrors, showsFailedLead, showsTextBelowNotice } from '../ReplyErrors';
import { MoodEyes } from '../eyes/Eyes';
import { replyIsFresh, useReplyDone } from '../eyes/replyDone';
import { sameRowProps } from './sameRow';
import { useMessageActions, type MessageContext } from './useMessageActions';
import { serverMessageText } from '@webui/utils/failedTurn';
import { buildCitationIndex, findCitations } from '@webui/utils/citations';

export interface AssistantBubbleProps {
    message: Message;
    /** The answer is still being written: the row stays hidden. */
    streaming?: boolean;
    /** How long the reply took, from the question before it. */
    latencyMs?: number;
    context?: MessageContext;
    /** The chat the answer is in; without it the answer shows no file changes. */
    sessionId?: string;
    /** The model-server fix under the chat explains this reply's failure. */
    fixShownBelow?: boolean;
    /** Continue is offered under this reply, so its cut-off note can name the buttons. */
    continueShown?: boolean;
}

// A reply with links stays walkable by element; plain prose reads as one block with its actions.
// A display formula that fails to draw becomes a code block with a Copy button, which must stay its own element.
const hasLinks = (text: string) => /\]\(|https?:|`|\[|\$\$/.test(text);

export const AssistantBubble = memo(function AssistantBubble({ message, streaming = false, latencyMs, context, sessionId, fixShownBelow = false, continueShown = false }: AssistantBubbleProps) {
    const t = useT();
    const documents = useLibraryDocs();
    // A reply the model server's outage ended reads in the interface language; other wording stays as sent.
    const content = useMemo(
        () => (streaming ? message.content : localizeServerDownReply(t, message.content, message.failure)),
        [streaming, message.content, message.failure, t],
    );
    const cutOff = streaming ? null : splitCutOff(content);
    // A reply the model or provider broke off: what was written, and the note under it in the app's language.
    const replyCut = useMemo(() => (streaming || cutOff ? null : splitReplyCut(message.content, message.failure)), [streaming, cutOff, message.content, message.failure]);
    const cancelled = content.trim() === SERVER_CANCELLED_TEXT;
    const text = cancelled ? '' : cutOff ? cutOff.body : replyCut ? replyCut.body : content;
    const activity = useMemo(() => savedActivity(message), [message]);
    const cards = message.cards ?? cardsFromSteps(message.agentSteps);
    const summaryFiles = message.turnSummary?.files;
    const writtenFiles = useMemo(() => summaryFiles?.map((f) => f.path), [summaryFiles]);
    const spoken = useMemo(() => cleanToolCallContent(text, false), [text]);
    // Stopped before its answer: what the turn wrote to the user is in its notes, so Copy takes those.
    const stoppedNotes = useMemo(
        () => (cancelled ? activity.steps.filter((s) => s.type === 'commentary').map((s) => s.detail?.trim() ?? '').filter(Boolean).join('\n\n') : ''),
        [cancelled, activity.steps],
    );
    const showAllStats = useAppearance((s) => s.showAnswerStats);
    const [statsOpen, setStatsOpen] = useState(false);
    const statsLine = streaming || cancelled ? null : answerStatsLine(latencyMs, message.stats, activity.ended, t);
    useEffect(() => {
        if (statsOpen && statsLine) AccessibilityInfo.announceForAccessibility(statsLine);
    }, [statsOpen]); // eslint-disable-line react-hooks/exhaustive-deps
    const actions = useMessageActions(
        message,
        cancelled ? stoppedNotes : text,
        context,
        statsLine && !showAllStats ? [{ label: t(statsOpen ? 'mobileApp.reply.stats.hide' : 'mobileApp.reply.stats.show'), icon: Info, onPress: () => setStatsOpen((v) => !v) }] : undefined,
    );
    // GAIA's eyes settle on a reaction to a reply that did its work; failed and stopped ones show their own notes.
    const eyesApply = !streaming && !cancelled && !activity.isError && !message.failed && spoken.trim() !== '';
    const mood = useMemo(() => (eyesApply ? replyMood(spoken) : null), [eyesApply, spoken]);
    const glyph = eyesApply ? finalGlyph(mood, spoken) : 'brain';
    const doneAt = useReplyDone((s) => s.at);
    const playsMood = eyesApply && !!context?.latest && activity.steps.length === 0 && mood !== null && replyIsFresh(doneAt);
    const citesLibrary = useMemo(() => findCitations(buildCitationIndex(documents), text).length > 0, [documents, text]);
    const answerText = (
        <Pressable
            onLongPress={cancelled ? undefined : actions.openSheet}
            accessibilityRole="text"
            accessible={!hasLinks(text) && !citesLibrary}
            minSize={0}
            {...(cancelled ? {} : actions.a11y)}
        >
            {text && !(!streaming && showsFailedLead(message, fixShownBelow)) ? (
                <Markdown text={activity.isError ? serverMessageText(t, text) : text} streaming={streaming} documents={documents} />
            ) : null}
        </Pressable>
    );
    // Every failed turn reads the same: steps, the cause, the turn's text, Details, then the buttons.
    const textBelowNotice = !streaming && !cancelled && showsTextBelowNotice(message, fixShownBelow);
    return (
        <Stack paddingX="lg" paddingY="xs">
            {!streaming && !cancelled ? <LibraryNotices notices={libraryNoticesOf(message)} /> : null}
            {playsMood && mood ? (
                <Row>
                    <MoodEyes mood={mood} />
                </Row>
            ) : null}
            {activity.steps.length > 0 ? <ActivityTimeline steps={activity.steps} answer={text} finalGlyph={glyph} /> : null}
            <AnswerCards cards={cards} />
            {sessionId && !streaming && !cancelled ? <SavedDocumentCards sessionId={sessionId} files={writtenFiles} /> : null}
            {textBelowNotice ? null : answerText}
            {!streaming && !cancelled ? <AnswerFooter latencyMs={latencyMs} stats={message.stats} ended={activity.ended} showStats={showAllStats || statsOpen} /> : null}
            {cutOff ? <CutOffNote cutOff={cutOff} continueShown={continueShown} /> : null}
            {replyCut ? (
                <Text role="label" tone="secondary" dir="auto" testID="reply-cut-note">
                    {localizeReplyCut(t, replyCut.note)}
                </Text>
            ) : null}
            {cancelled ? <StoppedNote stop={{ state: 'stopped' }} /> : null}
            {!streaming && !cancelled ? <SavedReplyErrors message={message} fixShownBelow={fixShownBelow} latest={!!context?.latest} body={textBelowNotice ? answerText : undefined} /> : null}
            {!streaming && !cancelled && isAgentNotGranted(spoken) ? <GrantNote /> : null}
            {!streaming && (!cancelled || stoppedNotes) ? (
                <Row>
                    <IconButton
                        icon={actions.copied ? Check : Copy}
                        label={actions.copied ? t('msg.copiedAria') : t('msg.copy')}
                        size="sm"
                        onPress={actions.copy}
                    />
                    {!cancelled && actions.regenerate ? (
                        <IconButton icon={RotateCcw} label={t('msg.tryAgain')} size="sm" onPress={actions.regenerate} testID="regenerate" />
                    ) : null}
                    {cancelled ? null : <IconButton icon={Ellipsis} label={t('msg.actions')} size="sm" onPress={actions.openSheet} />}
                </Row>
            ) : null}
            {actions.notice}
            {actions.sheet}
        </Stack>
    );
}, sameRowProps);
