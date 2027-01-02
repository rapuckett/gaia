// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState, type ReactNode } from 'react';

import { undoGroups, undoListHead } from '@webui/utils/undoGroups.core';
import { groupUntracked, untrackedChip, untrackedWarning } from '@webui/utils/untrackedWork';

import type { TurnChanges as Turn } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useTurnChanges, useUndoTurn } from '@/data';
import { describeHttpFailure, useT } from '@/i18n/useT';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { Button, Notice, Presence, Row, Stack, Swap, Text } from '@/ui';
import { TriangleAlert } from '@/ui/icons';

import { QuietNote } from '../QuietNote';

import { ChangesReview } from './ChangesReview';
import { ConflictNotice, PartialNotice, PcDetails } from './ConflictNotice';
import { WholeFileNames } from './FileNames';
import { conflictFiles, conflictText, isUnknownOriginal, loadFailure, partialUndo, undoRefusalText, undoResultText, untrackedNotice, type PartialUndo } from './changesText';
import { countAlike, useUndoChoices } from './undoChoices';
import { ListChanged, OriginalsOnPc, UndoVersions } from './UndoVersions';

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
    const loadError = listing.isError ? <LoadError error={listing.error} /> : null;
    if (!turn || (turn.files.length === 0 && !turn.incomplete)) return reportError ? loadError : null;
    return <TurnChangesRow sessionId={sessionId} turn={turn} loadError={loadError} reportError={reportError} />;
}

function LoadError({ error }: { error: unknown }) {
    const t = useT();
    const failure = loadFailure(error, t, { withReason: 'turnChanges.loadError', noReason: 'turnChanges.loadErrorNoReason' });
    return (
        <Stack paddingY="xs">
            <Notice tone="warning" role="note" message={failure.text} testID="turn-changes-load-error">
                {failure.detail ? <PcDetails text={failure.detail} testID="turn-changes-load" /> : null}
            </Notice>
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

/** What undoing does, file by file; "+N more" opens the review, which has them all. */
function UndoGroups({ files, onMore }: { files: Turn['files']; onMore: () => void }) {
    const t = useT();
    const among = files.map((file) => file.path);
    return undoGroups(files).map(({ change, heading, paths }) => {
        const alike = countAlike(paths);
        const shown = alike.slice(0, undoListHead(alike.map((file) => file.path)).shown.length);
        const more = paths.length - shown.reduce((sum, file) => sum + file.count, 0);
        return (
            <Stack key={change} gap="xs" testID={`turn-changes-group-${change}`}>
                <Text role="caption" weight="semibold" tone="secondary" dir="auto" accessibilityRole="header">
                    {t(heading)}
                </Text>
                <WholeFileNames files={shown} among={among} />
                {more > 0 ? (
                    <Row>
                        <Button size="sm" variant="ghost" label={t('turnUndo.more', { n: more })} onPress={onMore} testID={`turn-changes-more-${change}`} />
                    </Row>
                ) : null}
            </Stack>
        );
    });
}

/** `loadError` stands in for a row whose list couldn't be read again, unless the row still says what an undo did. */
function TurnChangesRow({ sessionId, turn, loadError, reportError }: { sessionId: string; turn: Turn; loadError: ReactNode; reportError: boolean }) {
    const t = useT();
    const pc = useNeedsPc();
    const undoTurn = useUndoTurn(sessionId);
    const [phase, setPhase] = useState<Phase>('idle');
    const [message, setMessage] = useState<string | null>(null);
    const [detail, setDetail] = useState<string | undefined>(undefined);
    const [refused, setRefused] = useState(false);
    const [files, setFiles] = useState<string[] | undefined>(undefined);
    const [reviewing, setReviewing] = useState(false);
    const [partial, setPartial] = useState<(PartialUndo & { detail: string }) | null>(null);

    // Only when an attempt ends, or the person moves on: until then the last result stays where it is.
    const clear = () => {
        setMessage(null);
        setDetail(undefined);
        setRefused(false);
        setPartial(null);
    };
    const keep = () => {
        setPhase('idle');
        clear();
    };

    const count = turn.files.length;
    const undone = Boolean(turn.restored_at);
    const choices = useUndoChoices(turn.files);
    const groups = groupUntracked(turn.untracked, t);

    const undo = async () => {
        setPhase('working');
        try {
            const result = await undoTurn(turn.turn_id, choices.ticked);
            clear();
            setMessage(undoResultText(result, t));
            setPhase('done');
        } catch (err) {
            clear();
            const conflict = err instanceof GaiaApiError && err.status === 409 && err.body?.status === 'conflict';
            const refusal = undoRefusalText(err, t);
            const part = partialUndo(err);
            if (part) {
                setPartial({ ...part, detail: (err as GaiaApiError).detail });
            } else if (conflict) {
                setMessage(conflictText(t, 'mobileApp.changes.undoTurnConflict'));
                setDetail((err as GaiaApiError).detail);
                setFiles(conflictFiles(err as GaiaApiError));
            } else if (isUnknownOriginal(err)) {
                choices.refuse();
                setMessage(t('mobileApp.changes.originalRefused'));
                setRefused(true);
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

    if (loadError && !message && !partial && phase !== 'working') return reportError ? loadError : null;
    // One element through every phase, so opening the question again only slides it.
    const note = (
        <Presence show={!!message && phase !== 'conflict'} kind="height">
            {/* With the row's own `xs` gap this leaves `md` on both sides. */}
            <Stack paddingY="sm">
                <Swap keyed={message ?? ''}>
                    <Notice tone={phase === 'done' ? 'success' : refused ? 'warning' : 'danger'} message={message ?? undefined} detail={detail} testID="turn-changes-message" />
                </Swap>
            </Stack>
        </Presence>
    );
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
                        {!undone && phase !== 'done' && phase !== 'confirm' && phase !== 'conflict' ? (
                            <Button
                                size="sm"
                                variant="secondary"
                                label={phase === 'working' ? t('chg.undoing') : t('mobileApp.changes.undo')}
                                busy={phase === 'working'}
                                disabled={phase === 'working'}
                                onPress={() => { choices.ask(); setPhase('confirm'); }}
                                testID="turn-changes-undo"
                            />
                        ) : null}
                    </Row>
                    <Presence show={phase === 'confirm'} kind="height">
                        <Text role="caption" dir="auto">
                            {t.plural('mobileApp.changes.confirm', count)}
                        </Text>
                    </Presence>
                    {note}
                    <Presence show={phase === 'confirm'} kind="height">
                        {phase === 'confirm' ? (
                            <Stack gap="sm" testID="turn-changes-ask">
                                <UndoGroups files={turn.files} onMore={() => { setPhase('idle'); setReviewing(true); }} />
                                <Swap keyed={choices.changed}>
                                    {choices.changed ? (
                                        <ListChanged onAgain={choices.ask} onCancel={() => setPhase('idle')} testID="turn-changes" />
                                    ) : (
                                        <Stack gap="sm">
                                            {choices.here.length ? (
                                                <Stack gap="xs">
                                                    <Text role="caption" dir="auto" accessibilityRole="header">
                                                        {t('turnChanges.versions')}
                                                    </Text>
                                                    <UndoVersions files={choices.here} text={t('turnChanges.versions')} ticked={choices.ticked} onChange={choices.setTicked} testID="turn-changes-original" />
                                                </Stack>
                                            ) : null}
                                            <OriginalsOnPc alike={choices.alike} refused={choices.refused} testID="turn-changes-original-on-pc" />
                                            <Row gap="sm" wrap stack>
                                                <Button locked={pc} size="sm" variant="danger" label={t.plural('turnUndo.putBack', count)} onPress={() => void undo()} testID="turn-changes-confirm" />
                                                <Button size="sm" variant="secondary" label={t('mobileApp.changes.cancel')} onPress={() => setPhase('idle')} testID="turn-changes-cancel" />
                                            </Row>
                                        </Stack>
                                    )}
                                </Swap>
                            </Stack>
                        ) : null}
                    </Presence>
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
            <Presence show={!!message && phase === 'conflict'} kind="height">
                {message ? <ConflictNotice message={message} files={files} detail={detail} onKeep={keep} testID="turn-changes" /> : null}
            </Presence>
            <Presence show={!!partial} kind="height">
                {partial ? <PartialNotice message={t.plural('turnUndo.partial', partial.total, { a: partial.putBack })} files={partial.notChanged} detail={partial.detail} testID="turn-changes" /> : null}
            </Presence>
            {loadError}
            {reviewing ? <ChangesReview sessionId={sessionId} turn={turn} onClose={() => setReviewing(false)} /> : null}
        </Stack>
    );
}
