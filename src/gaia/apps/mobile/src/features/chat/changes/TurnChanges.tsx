// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { groupUntracked, untrackedChip, untrackedWarning } from '@webui/utils/untrackedWork';

import type { TurnChanges as Turn } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useTurnChanges, useUndoTurn } from '@/data';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { Button, Disclosure, Notice, Row, Stack, Text } from '@/ui';
import { TriangleAlert } from '@/ui/icons';

import { QuietNote } from '../QuietNote';

import { ChangesReview } from './ChangesReview';
import { conflictText, loadFailure, undoneText, undoRefusalText, untrackedNotice } from './changesText';

type Phase = 'idle' | 'confirm' | 'working' | 'conflict' | 'done';

interface TurnChangesProps {
    sessionId: string;
    messageId: number;
    reportError?: boolean;
}

/** "Review changes" and "Undo this turn" under an answer whose turn changed files. `reportError` is false on all but one answer, so a failed listing is said once. */
export function TurnChanges({ sessionId, messageId, reportError = true }: TurnChangesProps) {
    const listing = useTurnChanges(sessionId);
    const turn = listing.data?.find((candidate) => candidate.message_id === messageId);
    if (listing.isError) return reportError ? <LoadError error={listing.error} /> : null;
    if (!turn || (turn.files.length === 0 && !turn.incomplete)) return null;
    return <TurnChangesRow sessionId={sessionId} turn={turn} />;
}

function LoadError({ error }: { error: unknown }) {
    const t = useT();
    const failure = loadFailure(error, t, { withReason: 'turnChanges.loadError', noReason: 'turnChanges.loadErrorNoReason' });
    return (
        <Stack paddingY="xs">
            <Notice tone="warning" role="note" message={failure.text} detail={failure.detail} testID="turn-changes-load-error" />
        </Stack>
    );
}

function UntrackedList({ groups }: { groups: ReturnType<typeof groupUntracked> }) {
    const { message, detail } = untrackedNotice('', groups);
    const titles = message.replace(/^\n/, '');
    return (
        <Stack gap="xs">
            {titles ? (
                <Text role="caption" dir="auto">
                    {titles}
                </Text>
            ) : null}
            {detail ? (
                <Text role="caption" tone="muted" dir="ltr" selectable>
                    {detail}
                </Text>
            ) : null}
        </Stack>
    );
}

function TurnChangesRow({ sessionId, turn }: { sessionId: string; turn: Turn }) {
    const t = useT();
    const pc = useNeedsPc();
    const undoTurn = useUndoTurn(sessionId);
    const [phase, setPhase] = useState<Phase>('idle');
    const [message, setMessage] = useState<string | null>(null);
    const [detail, setDetail] = useState<string | undefined>(undefined);
    const [refused, setRefused] = useState(false);
    const [reviewing, setReviewing] = useState(false);
    const [detailsOpen, setDetailsOpen] = useState(false);

    const keep = () => {
        setPhase('idle');
        setMessage(null);
        setDetail(undefined);
        setDetailsOpen(false);
    };

    const count = turn.files.length;
    const undone = Boolean(turn.restored_at);
    const groups = groupUntracked(turn.untracked, t);

    const undo = async () => {
        setPhase('working');
        setMessage(null);
        setDetail(undefined);
        setDetailsOpen(false);
        setRefused(false);
        try {
            const result = await undoTurn(turn.turn_id);
            setMessage(undoneText(result, t));
            setPhase('done');
        } catch (err) {
            const conflict = err instanceof GaiaApiError && err.status === 409 && err.body?.status === 'conflict';
            const refusal = undoRefusalText(err, t);
            if (conflict) {
                setMessage(conflictText(t, 'mobileApp.changes.undoTurnConflict'));
                setDetail((err as GaiaApiError).detail);
            } else if (refusal) {
                setMessage(refusal);
                setRefused(true);
            } else {
                const split = describeHttpFailure(err, t);
                setMessage(split.text);
                setDetail(split.detail);
            }
            setPhase(conflict ? 'conflict' : 'idle');
        }
    };

    return (
        <Stack gap="xs" paddingY="xs" testID="turn-changes">
            {count > 0 ? (
                <Stack gap="xs">
                    <Text role="caption" tone="secondary" dir="auto">
                        {t.plural('mobileApp.changes.summary', count)}
                        {undone ? ` · ${t('mobileApp.changes.undone')}` : ''}
                    </Text>
                    <Row gap="sm" wrap stack>
                        <Button size="sm" variant="secondary" label={t('chg.review')} onPress={() => setReviewing(true)} testID="turn-changes-review" />
                        {!undone && phase !== 'confirm' && phase !== 'conflict' ? (
                            <Button
                                size="sm"
                                variant="secondary"
                                label={phase === 'working' ? t('chg.undoing') : t('mobileApp.changes.undo')}
                                busy={phase === 'working'}
                                disabled={phase === 'working'}
                                onPress={() => setPhase('confirm')}
                                testID="turn-changes-undo"
                            />
                        ) : null}
                    </Row>
                    {phase === 'confirm' ? (
                        <Stack gap="sm">
                            <Text role="caption" dir="auto">
                                {t.plural('mobileApp.changes.confirm', count)}
                            </Text>
                            <Row gap="sm" wrap stack>
                                <Button locked={pc} size="sm" variant="primary" label={t('mobileApp.changes.confirmYes')} onPress={() => void undo()} testID="turn-changes-confirm" />
                                <Button size="sm" variant="secondary" label={t('mobileApp.changes.cancel')} onPress={() => setPhase('idle')} testID="turn-changes-cancel" />
                            </Row>
                        </Stack>
                    ) : null}
                </Stack>
            ) : null}
            {turn.incomplete ? (
                <QuietNote
                    icon={TriangleAlert}
                    label={untrackedChip(turn.untracked, t)}
                    text={untrackedWarning(turn.untracked, { also: count > 0 }, t)}
                    testID="turn-changes-untracked"
                >
                    <UntrackedList groups={groups} />
                </QuietNote>
            ) : null}
            {message ? (
                <Notice
                    tone={phase === 'done' ? 'success' : refused ? 'warning' : 'danger'}
                    message={message}
                    detail={phase === 'conflict' ? undefined : detail}
                    testID="turn-changes-message"
                >
                    {phase === 'conflict' ? (
                        <Stack gap="sm">
                            <Row gap="sm" wrap stack>
                                <Button size="sm" variant="secondary" label={t('chg.keep')} onPress={keep} testID="turn-changes-keep" />
                            </Row>
                            {detail ? (
                                <Disclosure title={t('failedTurn.details')} open={detailsOpen} onToggle={() => setDetailsOpen((v) => !v)} headerTestID="turn-changes-details-toggle">
                                    <Text role="caption" tone="muted" dir="ltr" selectable testID="turn-changes-details-text">
                                        {detail}
                                    </Text>
                                </Disclosure>
                            ) : null}
                        </Stack>
                    ) : null}
                </Notice>
            ) : null}
            {reviewing ? <ChangesReview sessionId={sessionId} turn={turn} onClose={() => setReviewing(false)} /> : null}
        </Stack>
    );
}
