// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { finalGlyph, replyMood } from '@webui/utils/gaiaEyes';
import { isAuthRequiredMessage } from '@webui/utils/connectorRetry.core';
import { cardsFromSteps } from '@webui/utils/renderCards.core';
import { cleanToolCallContent } from '@webui/utils/toolCallContent';
import { localizeServerDownReply } from '@webui/utils/serverDownReply';
import { SERVER_CANCELLED_TEXT, splitCutOff } from '@webui/utils/turnEnding.core';
import { splitUnreadImages } from '@webui/utils/unreadImages.core';

import type { Message } from '@/api/client.types';
import { memo, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';

import { useLibraryDocs } from '@/data';
import { useT } from '@/i18n/useT';
import { Button, IconButton, Notice, Presence, Pressable, Row, ScrollLongPress, Stack, Text, useAppearance } from '@/ui';
import { Check, Copy, Ellipsis, Flag, Info, RotateCcw, Square, Volume2 } from '@/ui/icons';
import { ReadAloudButton, ReadAloudErrorNotice, useReadAloud } from '@/features/audio/ReadAloud';
import { readAloudId } from '@/features/audio/useChatReadAloud';
import { openUnreadImages } from '@/features/states/openUnreadImages';
import { UnreadImagesNotice } from '@/features/states/UnreadImagesNotice';
import { useSpeech } from '@/features/voice/speech';
import { useIsRetrying } from '@/state/chatStreamSelectors';

import { TurnChanges } from '../changes/TurnChanges';
import { ActivityTimeline } from '../activity/ActivityTimeline';
import { AnswerFooter, answerStatsLine } from '../activity/AnswerFooter';
import { savedActivity } from '../activity/savedActivity';
import { AnswerCards } from '../cards/RenderCard';
import { SavedDocumentCards } from '../documents/DocumentCards';
import { turnSummaryOf } from '../session-panel/turnSummary';
import { EmailConnect } from '../EmailConnect';
import { IndexFailureNotices, indexFailuresOf } from '../IndexFailures';
import { LibraryNotices, libraryNoticesOf } from '../LibraryNotices';
import { GrantNote, isAgentNotGranted } from '../GrantNote';
import { CutOffNote, StoppedNote } from '../EndingNotes';
import { Markdown } from '../markdown/Markdown';
import { SavedReplyErrors, showsFailedLead, showsTextBelowNotice } from '../ReplyErrors';
import { MoodEyes } from '../eyes/Eyes';
import { replyIsFresh, useReplyDone } from '../eyes/replyDone';
import { AnswerComparison } from '../compare/AnswerComparison';
import { useAnswerComparison } from '../compare/useAnswerComparison';
import { sameRowProps } from './sameRow';
import { splitSpokenLead, withoutSpokenTags } from './spokenLead';
import { useReportAnswer } from './useReportAnswer';
import { useMessageActions, type MessageContext } from './useMessageActions';
import { serverMessageText } from '@webui/utils/failedTurn';
import { localizeReplyCut, splitReplyCut } from '@webui/utils/replyCut.core';
import { buildCitationIndex, findCitations } from '@webui/utils/citations';
import { dominantDirection } from '@webui/i18n/textDirection.core';

function tapped(): void {
    // Loaded on use: the web build of expo-haptics reads window.matchMedia as it loads.
    import('expo-haptics')
        .then((Haptics) => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light))
        // tap-feedback: the button already says "Copied"
        .catch((err: unknown) => console.warn('[chat] could not play the haptic', err));
}

export interface AssistantBubbleProps {
    message: Message;
    /** The answer is still being written: the row stays hidden. */
    streaming?: boolean;
    /** How long the reply took, from the question before it. */
    latencyMs?: number;
    context?: MessageContext;
    /** The chat the answer is in; without it the answer shows no file changes. */
    sessionId?: string;
    /** The newest answer, which alone reports a failed read of the chat's file changes. */
    newest?: boolean;
    /** The model-server fix under the chat explains this reply's failure. */
    fixShownBelow?: boolean;
    /** Continue is offered under this reply, so its cut-off note can name the buttons. */
    continueShown?: boolean;
    /** This reply is to a question asked again that got no answer, so the earlier answer is still above. */
    earlierKept?: boolean;
}

// A reply with links stays walkable by element; plain prose reads as one block with its actions.
// A display formula that fails to draw becomes a code block with a Copy button, which must stay its own element.
const hasLinks = (text: string) => /\]\(|https?:|`|\[|\$\$/.test(text);

export const AssistantBubble = memo(function AssistantBubble({ message, streaming = false, latencyMs, context, sessionId, newest = false, fixShownBelow = false, continueShown = false, earlierKept = false }: AssistantBubbleProps) {
    const t = useT();
    const documents = useLibraryDocs();
    // The images a run GAIA did on its own left out, shown apart from its answer.
    const unread = useMemo(() => (streaming ? null : splitUnreadImages(t, message.content, message.unread_images)), [streaming, message.content, message.unread_images, t]);
    const sent = unread ? unread.body : message.content;
    // A reply the model server's outage ended reads in the interface language; other wording stays as sent.
    const content = useMemo(
        () => (streaming ? sent : localizeServerDownReply(t, sent, message.failure)),
        [streaming, sent, message.failure, t],
    );
    const cutOff = streaming ? null : splitCutOff(content);
    // A reply the model or provider broke off: what was written, and the note under it in the app's language.
    const replyCut = useMemo(() => (streaming || cutOff ? null : splitReplyCut(sent, message.failure)), [streaming, cutOff, sent, message.failure]);
    const cancelled = content.trim() === SERVER_CANCELLED_TEXT;
    const text = cancelled ? '' : withoutSpokenTags(cutOff ? cutOff.body : replyCut ? replyCut.body : content);
    /** All the reply says, for reading aloud and copying. */
    const said = [text, unread?.note].filter(Boolean).join('\n\n');
    const activity = useMemo(() => savedActivity(message), [message]);
    const cards = message.cards ?? cardsFromSteps(message.agentSteps);
    const { lead, body } = useMemo(() => splitSpokenLead(cutOff ? cutOff.body : replyCut ? replyCut.body : cancelled ? '' : content), [cutOff, replyCut, cancelled, content]);
    const summaryFiles = turnSummaryOf(message)?.files;
    const writtenFiles = useMemo(() => summaryFiles?.map((f) => f.path), [summaryFiles]);
    const leadDir = useMemo(() => dominantDirection(lead), [lead]);
    const spoken = useMemo(() => cleanToolCallContent(said, false), [said]);
    const speakId = readAloudId(message);
    const readAloud = useReadAloud(speakId, spoken);
    // Read aloud runs on the phone's own voice; a build without it offers none.
    const speechAvailable = useSpeech().speech !== null;
    const readable = !streaming && !cancelled && !activity.isError && spoken.trim() !== '';
    // Stopped before its answer: what the turn wrote to the user is in its notes, so Copy takes those.
    const stoppedNotes = useMemo(
        () => (cancelled ? activity.steps.filter((s) => s.type === 'commentary').map((s) => withoutSpokenTags(s.detail?.trim() ?? '')).filter(Boolean).join('\n\n') : ''),
        [cancelled, activity.steps],
    );
    const showAllStats = useAppearance((s) => s.showAnswerStats);
    const [statsOpen, setStatsOpen] = useState(false);
    const statsLine = streaming || cancelled ? null : answerStatsLine(latencyMs, message.stats, activity.ended, t);
    useEffect(() => {
        if (statsOpen && statsLine) AccessibilityInfo.announceForAccessibility(statsLine);
    }, [statsOpen]); // eslint-disable-line react-hooks/exhaustive-deps
    const { report, copied: reportCopied } = useReportAnswer(said, message.stats?.model);
    const actions = useMessageActions(
        message,
        cancelled ? stoppedNotes : said,
        context,
        undefined,
        readable && speechAvailable ? [{ label: readAloud.label, icon: readAloud.active ? Square : Volume2, onPress: readAloud.toggle }] : undefined,
        [
            ...(statsLine && !showAllStats
                ? [{ label: t(statsOpen ? 'mobileApp.reply.stats.hide' : 'mobileApp.reply.stats.show'), icon: Info, onPress: () => setStatsOpen((v) => !v) }]
                : []),
            ...(!streaming && !cancelled && said.trim() ? [{ label: t('mobileApp.answerReport.action'), icon: Flag, onPress: report }] : []),
        ],
    );
    // GAIA's eyes settle on a reaction to a reply that did its work; failed and stopped ones show their own notes.
    const eyesApply = !streaming && !cancelled && !activity.isError && !message.failed && spoken.trim() !== '';
    const mood = useMemo(() => (eyesApply ? replyMood(spoken) : null), [eyesApply, spoken]);
    const glyph = eyesApply ? finalGlyph(mood, spoken) : 'brain';
    const doneAt = useReplyDone((s) => s.at);
    const playsMood = eyesApply && !!context?.latest && activity.steps.length === 0 && mood !== null && replyIsFresh(doneAt);
    const citesLibrary = useMemo(() => findCitations(buildCitationIndex(documents), text).length > 0, [documents, text]);
    const compare = useAnswerComparison(message.session_id);
    const retrying = useIsRetrying(message.session_id);
    const answerText = (
        <Pressable
            onLongPress={cancelled ? undefined : actions.openSheet}
            accessibilityRole="text"
            accessible={!hasLinks(text) && !citesLibrary}
            minSize={0}
            {...(cancelled ? {} : actions.a11y)}
        >
            {text && !(!streaming && showsFailedLead(message, fixShownBelow)) ? (
                <>
                    {lead ? (
                        <View style={{ marginBottom: 6 }}>
                            <Text role="prose" weight="semibold" dir={leadDir} align={leadDir === 'auto' ? undefined : leadDir} testID="spoken-lead">
                                {lead}
                            </Text>
                        </View>
                    ) : null}
                    {body.trim() ? (
                        <ScrollLongPress.Provider value={actions.openSheet}>
                            <Markdown text={activity.isError ? serverMessageText(t, body) : body} streaming={streaming} documents={documents} />
                        </ScrollLongPress.Provider>
                    ) : null}
                </>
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
            {activity.steps.length > 0 ? <ActivityTimeline steps={activity.steps} answer={text} finalGlyph={glyph} stoppedShort={activity.ended !== undefined} /> : null}
            <AnswerCards cards={cards} />
            {sessionId && !streaming && !cancelled ? <SavedDocumentCards sessionId={sessionId} files={writtenFiles} /> : null}
            {textBelowNotice ? null : answerText}
            {!streaming && !cancelled ? <IndexFailureNotices failures={indexFailuresOf(message)} /> : null}
            {!streaming && !cancelled ? <AnswerFooter latencyMs={latencyMs} stats={message.stats} ended={activity.ended} showStats={showAllStats || statsOpen} /> : null}
            {sessionId && !streaming && !cancelled && message.id > 0 ? (
                <TurnChanges sessionId={sessionId} messageId={message.id} reportError={newest} />
            ) : null}
            {cutOff ? <CutOffNote cutOff={cutOff} continueShown={continueShown} /> : null}
            {replyCut ? (
                <Text role="label" tone="secondary" dir="auto" testID="reply-cut-note">
                    {localizeReplyCut(t, replyCut.note)}
                </Text>
            ) : null}
            {cancelled ? <StoppedNote stop={{ state: 'stopped' }} /> : null}
            {unread ? <UnreadImagesNotice note={unread.note} setting={unread.setting} documents={unread.documents} onOpen={openUnreadImages} /> : null}
            <Presence show={!!message.notSaved && !activity.isError}>
                {message.notSaved && !activity.isError ? (
                    <Notice tone="danger" message={serverMessageText(t, message.notSaved)} testID="not-saved">
                        <Button
                            variant="secondary"
                            icon={actions.copied ? Check : Copy}
                            label={actions.copied ? t('msg.copiedAria') : t('msg.copy')}
                            onPress={() => {
                                actions.copy();
                                tapped();
                            }}
                            testID="not-saved-copy"
                        />
                    </Notice>
                ) : null}
            </Presence>
            {!streaming && earlierKept ? (
                <Text role="caption" tone="secondary" testID="earlier-kept">
                    {t('msg.earlierKept')}
                </Text>
            ) : null}
            {!streaming && !cancelled ? <SavedReplyErrors message={message} fixShownBelow={fixShownBelow} latest={!!context?.latest} body={textBelowNotice ? answerText : undefined} /> : null}
            {!streaming && !cancelled && isAgentNotGranted(spoken) ? <GrantNote /> : null}
            {!streaming && !cancelled && !isAgentNotGranted(spoken) && isAuthRequiredMessage(spoken) ? <EmailConnect content={spoken} /> : null}
            {!streaming && (!cancelled || stoppedNotes) ? (
                <Row>
                    {readable && speechAvailable ? <ReadAloudButton control={readAloud} /> : null}
                    <IconButton
                        icon={actions.copied ? Check : Copy}
                        scaled
                        label={actions.copied ? t('msg.copiedAria') : t('msg.copy')}
                        size="sm"
                        onPress={actions.copy}
                    />
                    {!cancelled && actions.regenerate ? (
                        <IconButton icon={RotateCcw} label={t('msg.tryAgain')} size="sm" busy={retrying} onPress={actions.regenerate} testID="regenerate" />
                    ) : null}
                    {cancelled ? null : <IconButton icon={Ellipsis} label={t('msg.actions')} size="sm" onPress={actions.openSheet} testID="reply-more" />}
                </Row>
            ) : null}
            <ReadAloudErrorNotice messageId={speakId} />
            {actions.notice}
            <Presence show={reportCopied}>
                <Notice tone="success" role="status" message={t('msg.copiedAria')} testID="report-copied" />
            </Presence>
            {actions.sheet}
            {compare.comparison?.messageId === message.id ? (
                <AnswerComparison
                    original={message}
                    originalModel={message.stats?.model}
                    originalLatencyMs={latencyMs}
                    comparison={compare.comparison}
                    onKeep={(which) => void compare.keep(which)}
                    onClose={compare.close}
                />
            ) : null}
        </Stack>
    );
}, sameRowProps);
