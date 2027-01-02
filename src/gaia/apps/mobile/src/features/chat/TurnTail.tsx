// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { cardsFromEvents } from '@webui/utils/renderCards.core';

import { GaiaUnreachableError } from '@/api/errors';
import { ModelServerDownNotice } from '@/features/model/ModelServerDownNotice';
import { useLibraryDocs } from '@/data';
import { useT } from '@/i18n/useT';
import { useAnnounce } from '@/platform/useAnnounce';
import { Button, Notice, Row, Stack, Text } from '@/ui';
import { RotateCcw } from '@/ui/icons';
import { tEn } from '@webui/i18n/useT';
import { serverMessageText } from '@webui/utils/failedTurn';
import { eyesPhase } from '@webui/utils/gaiaEyes';

import { ActivityTimeline } from './activity/ActivityTimeline';
import { keepStepNames } from './activity/stepNames';
import { LiveEyes } from './eyes/Eyes';
import { endRunningSteps, stepsFromEvents } from './activity/stepsFromEvents';
import { AnswerCards } from './cards/RenderCard';
import { LiveDocumentCards } from './documents/DocumentCards';
import { chatErrorInfo, isModelServerDown } from './chatErrors';
import { StoppedNote } from './EndingNotes';
import { liveStatusLine } from './liveStatus';
import { IndexFailureNotices, indexFailuresFromEvents } from './IndexFailures';
import { LibraryNotices, libraryNoticesFromEvents } from './LibraryNotices';
import { Markdown } from './markdown/Markdown';
import { RecordingProgress } from './recording/RecordingProgress';
import type { TurnTail as Tail } from './tailState';

const clock = () => Date.now();

export interface TurnTailProps {
    tail: Tail;
    /** What the agent is doing now, or null for "Thinking...". Only used while the turn is live. */
    line: string | null;
    /** The turn is waiting on the person's answer. */
    awaitingUser?: boolean;
    /** Try again was tapped and is still finding out what to do. */
    retrying?: boolean;
    onTryAgain(): void;
    onContinue(): void;
    /** When the turn ended, for the time a cut-off step stops at; defaults to when the turn was seen to end. */
    endedAt?: number;
    /** The chat, so the documents the turn writes show as cards that open them. */
    sessionId?: string;
}

/** The running or just-ended turn, under the saved messages. */
export function TurnTail({ tail, line, awaitingUser = false, retrying = false, onTryAgain, onContinue, endedAt, sessionId }: TurnTailProps) {
    const t = useT();
    const documents = useLibraryDocs();
    const [stoppedAt, setStoppedAt] = useState<number | null>(null);
    // Set once when the turn is first seen ended, so a cut-off step's time stays put.
    if (tail.live && stoppedAt !== null) setStoppedAt(null);
    else if (!tail.live && stoppedAt === null) setStoppedAt(endedAt ?? clock());
    const ended = tail.live ? null : stoppedAt;
    const steps = useMemo(() => {
        const all = stepsFromEvents(tail.events, t);
        return ended === null ? all : endRunningSteps(all, ended);
    }, [tail.events, t, ended]);
    const cards = useMemo(() => cardsFromEvents(tail.events), [tail.events]);
    const libraryNotices = useMemo(() => libraryNoticesFromEvents(tail.events), [tail.events]);
    const indexFailures = useMemo(() => indexFailuresFromEvents(tail.events), [tail.events]);
    // A running step row already says what is happening.
    const rowRuns = steps.some((s) => s.active && s.type !== 'status');
    const showLine = tail.live && !rowRuns && (line !== null || !tail.text);
    const errorInfo = useMemo(() => (tail.error ? chatErrorInfo(tail.error, t) : null), [tail.error, t]);
    // The answer may still be on its way, so this is a warning.
    const lostPc = tail.error instanceof GaiaUnreachableError;
    useAnnounce(showLine ? (line ?? t('msg.thinking')) : null);
    return (
        <Stack gap="sm" paddingX="lg" paddingY="xs" testID="turn-tail">
            {!tail.live ? <LibraryNotices notices={libraryNotices} /> : null}
            <ActivityTimeline
                steps={steps}
                running={tail.live}
                awaitingUser={awaitingUser}
                answer={tail.text}
                stoppedShort={!tail.live && (!!tail.stop || !!tail.error || !!tail.failedReply)}
            />
            {tail.live ? <RecordingProgress events={tail.events} /> : null}
            <AnswerCards cards={cards} />
            {sessionId ? <LiveDocumentCards sessionId={sessionId} events={tail.events} live={tail.live} /> : null}
            {tail.text ? <Markdown text={tail.failedReply ? serverMessageText(t, tail.text) : tail.text} streaming={tail.live} documents={documents} /> : null}
            {!tail.live ? <IndexFailureNotices failures={indexFailures} /> : null}
            {showLine ? (
                <View accessibilityRole="progressbar" accessibilityLiveRegion="polite">
                    <Row gap="sm">
                        <LiveEyes phase={eyesPhase(liveStatusLine(tail.events, { waitingOnPerson: awaitingUser, answering: tail.text !== '' }, tEn), awaitingUser)} />
                        <Text role="label" tone="secondary" numberOfLines={1} testID="live-line">
                            {keepStepNames(line ?? t('msg.thinking'))}
                        </Text>
                    </Row>
                </View>
            ) : null}
            {errorInfo ? (
                <Notice
                    tone={lostPc ? 'warning' : 'danger'}
                    title={t(lostPc ? 'mobileApp.error.networkTitle' : 'msg.error')}
                    message={errorInfo.text}
                    detail={errorInfo.detail}
                    testID="reply-error"
                />
            ) : null}
            {tail.error && !tail.live && isModelServerDown(tail.error, t) ? <ModelServerDownNotice /> : null}
            {tail.stop ? <StoppedNote stop={tail.stop} /> : null}
            {tail.canContinue || tail.canTryAgain ? (
                <Row gap="sm" wrap stack>
                    {tail.canContinue ? <Button size="sm" label={t('msg.continue')} onPress={onContinue} testID="continue" /> : null}
                    {tail.canTryAgain ? (
                        <Button size="sm" icon={RotateCcw} label={t('msg.tryAgain')} busy={retrying} onPress={onTryAgain} testID="try-again" />
                    ) : null}
                </Row>
            ) : null}
        </Stack>
    );
}
