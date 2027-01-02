// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from 'react';

import { groupUntracked, untrackedWarning } from '@webui/utils/untrackedWork';
import { isolate } from '@webui/i18n/registry';

import type { GitRepo, SessionChanges } from '@/api/client.types';
import { GaiaApiError } from '@/api/errors';
import { useChangesActions, useSessionChanges, useSessionGit } from '@/data';
import { plainOr, serverText, useT } from '@/i18n/useT';
import { useNeedsPc } from '@/features/states/useNeedsPc';
import { FileName, Button, Notice, Presence, Row, Stack, Swap, Text } from '@/ui';

import { ChatChangesReview } from '../changes/ChatChangesReview';
import { ConflictNotice, PartialNotice } from '../changes/ConflictNotice';
import { conflictFiles, conflictText, countsText, filesRef, isUnknownOriginal, partialUndo, summaryText, totalText, undoRefusalText, undoResultText, untrackedNotice, type PartialUndo } from '../changes/changesText';
import { useUndoChoices } from '../changes/undoChoices';
import { ListChanged, OriginalsOnPc, UndoVersions } from '../changes/UndoVersions';
import { GitSheet, repoName, type GitKind } from '../changes/GitSheet';
import { failureNoticeProps } from '../header/failureText';
import { PanelSection } from './PanelSection';
import { useSessionPanelStore } from './panelStore';
import type { SectionProps } from './sections';

type UndoPhase = 'idle' | 'confirm' | 'working' | 'conflict' | 'done';

function baseName(path: string): string {
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? path;
}

/** What this chat changed on disk: totals, a review, Undo all, and in a git folder Commit and Create PR. Shows nothing for a chat that changed no files. */
export function ChangesSection({ sessionId, live }: SectionProps) {
    const t = useT();
    const { data: changes, error } = useSessionChanges(sessionId, live);
    // Kept here: after Undo all the list empties, and the result must stay readable.
    const [undone, setUndone] = useState<string | null>(null);
    const empty = !changes || changes.files.length === 0;
    if (!error && empty && !undone) return null;
    return (
        <PanelSection
            id="changes"
            title={t('chg.title')}
            summary={
                changes && !empty
                    ? summaryText(changes, t)
                    : undefined
            }
        >
            <Stack gap="md">
                {error ? <Notice tone="danger" {...failureNoticeProps(error, t, { withReason: 'chg.error', noReason: 'mobileApp.chg.errorShort' })} testID="changes-error" /> : null}
                {changes && !empty ? <ChangesBody sessionId={sessionId} live={live} changes={changes} onUndone={setUndone} /> : null}
                {empty && undone ? <Notice tone="success" message={undone} testID="changes-undone" /> : null}
                {changes && !empty ? <GitActions sessionId={sessionId} live={live} /> : null}
            </Stack>
        </PanelSection>
    );
}

function ChangesBody({ sessionId, live, changes, onUndone }: { sessionId: string; live: boolean; changes: SessionChanges; onUndone: (text: string) => void }) {
    const t = useT();
    const pc = useNeedsPc();
    const { undoAll } = useChangesActions(sessionId);
    const seed = useSessionPanelStore((s) => s.changesSeed);
    const [phase, setPhase] = useState<UndoPhase>(seed ? seed.phase : 'idle');
    const [message, setMessage] = useState<string | null>(seed?.phase === 'conflict' ? conflictText(t, 'mobileApp.changes.undoConflict') : null);
    const [detail, setDetail] = useState<string | undefined>(seed?.detail);
    const [refused, setRefused] = useState(false);
    const [files, setFiles] = useState<string[] | undefined>(seed?.files);
    const [reviewing, setReviewing] = useState(false);
    const [partial, setPartial] = useState<(PartialUndo & { detail: string }) | null>(null);
    // The list an Undo all already put back, until it is read again: undoing it twice would only clear the result.
    const [undoneList, setUndoneList] = useState<SessionChanges | null>(null);
    const count = changes.files.length;
    const choices = useUndoChoices(changes.files);
    const question = choices.here.length ? t('chg.versions') : t(count === 1 ? 'chg.confirm.one' : 'chg.confirm.other', { files: filesRef(count) });
    const groups = groupUntracked(changes.untracked, t);

    // Only when an attempt ends, or the person moves on: until then the last result stays where it is.
    const clear = () => {
        setMessage(null);
        setDetail(undefined);
        setRefused(false);
        setPartial(null);
    };
    const ask = () => {
        if (phase === 'done') clear();
        choices.ask();
        setPhase('confirm');
    };

    const run = async () => {
        setPhase('working');
        try {
            const text = undoResultText(await undoAll.mutateAsync(choices.ticked), t);
            clear();
            setMessage(text);
            setPhase('done');
            setUndoneList(changes);
            onUndone(text);
        } catch (err) {
            clear();
            const conflict = err instanceof GaiaApiError && err.status === 409 && err.body?.status === 'conflict';
            const refusal = undoRefusalText(err, t);
            const part = partialUndo(err);
            if (part) {
                setPartial({ ...part, detail: (err as GaiaApiError).detail });
            } else if (conflict) {
                setMessage(conflictText(t, 'mobileApp.changes.undoConflict'));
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
                const failure = failureNoticeProps(err, t, { withReason: 'mobileApp.chg.undoFailed', noReason: 'mobileApp.chg.undoFailedShort' });
                setMessage(failure.message);
                setDetail(failure.detail);
            }
            setPhase(conflict ? 'conflict' : 'idle');
        }
    };

    return (
        <Stack gap="md" testID="changes-body">
            <Stack gap="xs">
                <Text weight="semibold" dir="auto">
                    {totalText(changes, t)}
                    {changes.totals.uncounted > 0 ? ` · ${t.plural('chg.uncounted', changes.totals.uncounted)}` : ''}
                </Text>
                {changes.pending ? <Text role="caption" tone="muted">{t('chg.pending')}</Text> : null}
            </Stack>
            <Stack gap="md" accessibilityRole="list">
                {changes.files.map((file, i) => (
                    <Stack key={`${i}-${file.path}`} gap="xs" testID={`changes-file-${file.path}`}>
                        <FileName weight="medium">{baseName(file.path)}</FileName>
                        <Text role="caption" tone="muted" dir="auto">
                            {t(`chg.${file.change}`)}
                            {file.additions != null ? (
                                <>
                                    {' · '}
                                    <Text dir="ltr" testID={`changes-counts-${file.path}`}>
                                        {countsText(file.additions, file.deletions ?? 0)}
                                    </Text>
                                </>
                            ) : null}
                            {file.message_ids.length > 1 ? ` · ${t('chg.turns', { n: file.message_ids.length })}` : ''}
                        </Text>
                        {file.changed_since ? <Text role="caption" tone="warning" dir="auto">{t('chg.outside', { when: file.changed_since })}</Text> : null}
                    </Stack>
                ))}
            </Stack>
            {changes.incomplete ? (
                <Notice tone="warning" role="note" {...untrackedNotice(untrackedWarning(changes.untracked, { inChat: true }, t), groups)} testID="changes-untracked" />
            ) : null}
            <Row gap="sm" wrap stack>
                <Button size="sm" variant="secondary" label={t('chg.review')} onPress={() => setReviewing(true)} testID="changes-review" />
                {phase !== 'confirm' && phase !== 'conflict' && changes !== undoneList ? (
                    <Button
                        size="sm"
                        variant="secondary"
                        label={phase === 'working' ? t('chg.undoing') : t('chg.undoAll')}
                        busy={phase === 'working'}
                        disabled={phase === 'working' || live}
                        onPress={ask}
                        testID="changes-undo-all"
                    />
                ) : null}
            </Row>
            {live && phase !== 'confirm' && phase !== 'conflict' ? <Text role="caption" tone="muted">{t('chg.wait')}</Text> : null}
            <Presence show={phase === 'confirm' && !choices.changed} kind="height">
                <Text role="caption" dir="auto" accessibilityRole="header">
                    {question}
                </Text>
            </Presence>
            {/* One element through every phase, so opening the question again only slides it. */}
            <Presence show={!!message && phase !== 'conflict'} kind="height">
                <Swap keyed={message ?? ''}>
                    <Notice tone={phase === 'done' ? 'success' : refused ? 'warning' : 'danger'} message={message ?? undefined} detail={detail} testID="changes-undo-message" />
                </Swap>
            </Presence>
            <Presence show={phase === 'confirm'} kind="height">
                <Swap keyed={choices.changed}>
                    {choices.changed ? (
                        <ListChanged onAgain={choices.ask} onCancel={() => setPhase('idle')} testID="changes-undo" />
                    ) : (
                        <Stack gap="sm">
                            {choices.here.length ? <UndoVersions files={choices.here} text={question} ticked={choices.ticked} onChange={choices.setTicked} testID="changes-original" /> : null}
                            <OriginalsOnPc alike={choices.alike} refused={choices.refused} testID="changes-original-on-pc" />
                            <Row gap="sm" wrap stack>
                                <Button locked={pc} size="sm" variant="danger" label={t('chg.undoAll')} disabled={live} onPress={() => void run()} testID="changes-undo-confirm" />
                                <Button size="sm" variant="secondary" label={t('mobileApp.changes.cancel')} onPress={() => setPhase('idle')} testID="changes-undo-cancel" />
                            </Row>
                        </Stack>
                    )}
                </Swap>
            </Presence>
            <Presence show={!!message && phase === 'conflict'} kind="height">
                {message ? (
                    <ConflictNotice
                        message={message}
                        files={files}
                        detail={detail}
                        onKeep={() => {
                            setPhase('idle');
                            clear();
                        }}
                        testID="changes-undo"
                    />
                ) : null}
            </Presence>
            <Presence show={!!partial} kind="height">
                {partial ? <PartialNotice message={t.plural('turnUndo.partial', partial.total, { a: partial.putBack })} files={partial.notChanged} detail={partial.detail} testID="changes-undo" /> : null}
            </Presence>
            {reviewing ? <ChatChangesReview changes={changes} onClose={() => setReviewing(false)} /> : null}
        </Stack>
    );
}

/** The repo line with Commit… and Create PR…; hidden when the chat's files are in no repository. */
function GitActions({ sessionId, live }: { sessionId: string; live: boolean }) {
    const t = useT();
    const { data: git, error } = useSessionGit(sessionId, live);
    const { commit, pullRequest } = useChangesActions(sessionId);
    const [dialog, setDialog] = useState<{ kind: GitKind; repo: GitRepo } | null>(null);
    const [done, setDone] = useState<string | null>(null);

    if (error) return <Notice tone="danger" message={plainOr(t, 'chg.gitError', {}, error)} detail={serverText(error)} testID="changes-git-error" />;
    if (!git || !git.available || git.repos.length === 0) return null;

    const open = (kind: GitKind, repo: GitRepo) => {
        setDone(null);
        setDialog({ kind, repo });
    };
    const nothingToCommit = (repo: GitRepo) => !repo.status_unchecked && repo.uncommitted.length === 0;
    return (
        <Stack gap="md" testID="changes-git">
            {git.repos.map((repo) => (
                <Stack key={repo.root} gap="sm" testID={`changes-repo-${repo.root}`}>
                    <Text role="caption" tone="muted" dir="auto">
                        {`${isolate(repoName(repo.root), 'ltr')} · ${isolate(repo.branch, 'ltr')}`}
                        {nothingToCommit(repo) && repo.files.length > 0 ? ` · ${t('mobileApp.changes.git.committed')}` : ''}
                    </Text>
                    {repo.status_unchecked ? <Text role="caption" tone="muted" testID="changes-status-unchecked">{t('mobileApp.changes.git.statusUnchecked')}</Text> : null}
                    <Row gap="sm" wrap stack>
                        <Button
                            size="sm"
                            variant="secondary"
                            label={t('mobileApp.changes.git.commit')}
                            disabled={live || nothingToCommit(repo)}
                            onPress={() => open('commit', repo)}
                            testID="changes-commit"
                        />
                        <Button
                            size="sm"
                            variant="secondary"
                            label={t('mobileApp.changes.git.pr')}
                            disabled={live || repo.pr_blocked != null}
                            onPress={() => open('pr', repo)}
                            testID="changes-pr"
                        />
                    </Row>
                    {live ? <Text role="caption" tone="muted">{t('chg.wait')}</Text> : null}
                    {!live && nothingToCommit(repo) ? <Text role="caption" tone="muted">{t('mobileApp.changes.git.nothingToCommit')}</Text> : null}
                    {repo.pr_blocked ? <Text role="caption" tone="muted" dir="auto">{repo.pr_blocked}</Text> : null}
                </Stack>
            ))}
            {done ? <Notice tone="success" message={done} testID="changes-git-done" /> : null}
            {dialog ? (
                <GitSheet
                    kind={dialog.kind}
                    repo={dialog.repo}
                    onClose={() => setDialog(null)}
                    onDone={(text) => {
                        setDialog(null);
                        setDone(text);
                    }}
                    onRun={async ({ title, body }) => {
                        if (dialog.kind === 'commit') {
                            const res = await commit.mutateAsync({ root: dialog.repo.root, message: `${title.trim()}\n\n${body.trim()}`.trim() });
                            return t.plural('mobileApp.changes.git.committedAs', res.files.length, { hash: isolate(res.commit, 'ltr') });
                        }
                        const res = await pullRequest.mutateAsync({ root: dialog.repo.root, title, body });
                        return t('mobileApp.changes.git.opened', { url: isolate(res.url, 'ltr') });
                    }}
                />
            ) : null}
        </Stack>
    );
}
