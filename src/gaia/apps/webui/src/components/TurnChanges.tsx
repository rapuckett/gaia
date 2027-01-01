// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Fragment, useCallback, useState } from 'react';
import { AlertTriangle, FileDiff as FileDiffIcon, Info, Undo2 } from 'lucide-react';
import * as api from '../services/api';
import { useTurnChanges } from '../hooks/useTurnChanges';
import { pluralKey, type PluralKey, type Say } from '../i18n/registry';
import { useT } from '../i18n/useT';
import { keptCopiesNote } from '../utils/keptCopies';
import { announceUndo } from '../utils/undoEvents';
import { undoneText } from '../utils/undoneText';
import { isUndoFixable, requestErrorText, undoRefusalRef } from '../utils/requestErrors';
import { groupUntracked, untrackedChip, untrackedWarning } from '../utils/untrackedWork';
import { ChangesReview } from './ChangesReview';
import { QuietNote } from './QuietNote';
import { UndoConfirmDialog, UndoFileList } from './UndoConfirmDialog';
import { UndoVersions } from './UndoVersions';
import './TurnChanges.css';

/** Raw text that may break after a path separator or at a space, and nowhere else (not at a hyphen). */
export const breakAtSeparators = (text: string) => text.split(/(?<=[\\/])/).map((part, i) => (
    <Fragment key={i}>
        {i > 0 && <wbr />}
        {part.split(/(\s+)/).map((word, j) => (/^\s*$/.test(word) ? word : <span key={j} className="turn-changes-nobreak">{word}</span>))}
    </Fragment>
));

type Phase = 'idle' | 'confirm' | 'working' | 'conflict' | 'done';

interface UndoMessage {
    text: string;
    detail?: string;
    fixable?: boolean;
    /** Why nothing changed, when known. */
    reason?: string;
    /** Files an undo left as they were. */
    notChanged?: string[];
}

const FILE_IN_USE = /being used by another process|WinError 3[23]|Errno 16\b|text file busy|resource busy/i;

const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

interface TurnChangesProps {
    sessionId: string;
    messageId: number;
}

/** "Undo this turn" and "Review changes" under an answer whose turn changed files. */
export function TurnChanges({ sessionId, messageId }: TurnChangesProps) {
    const t = useT();
    const { turn, error: loadError, refresh } = useTurnChanges(sessionId, messageId);
    // Older sessions may have no snapshot, even when a file was written.
    const unrecorded = !turn || (turn.files.length === 0 && !turn.incomplete);
    const [phase, setPhase] = useState<Phase>('idle');
    const [message, setMessage] = useState<UndoMessage | null>(null);
    const [conflicts, setConflicts] = useState<string[]>([]);
    const [reviewing, setReviewing] = useState(false);
    const [originals, setOriginals] = useState<string[]>([]);

    const undo = useCallback(async (force: boolean) => {
        if (!turn) return;
        setPhase('working');
        setMessage(null);
        try {
            const result = await api.undoTurn(sessionId, turn.turn_id, force, originals);
            setConflicts([]);
            setMessage({ text: undoneText(result, t) + t.compose((say) => keptCopiesNote(result.kept_copies, say)) });
            setPhase('done');
            announceUndo(sessionId);
            await refresh();
        } catch (err) {
            const refusal = undoRefusalRef(err);
            if (refusal) {
                setMessage({ text: requestErrorText(err, t), fixable: isUndoFixable(err) });
                setPhase('idle');
                return;
            }
            if (err instanceof api.ApiError && err.reason === 'conflict') {
                setConflicts(stringList((err.body?.conflicts as Array<{ path?: unknown }> | undefined)?.map((c) => c.path)));
                setMessage(null);
                setPhase('conflict');
                return;
            }
            if (err instanceof api.ApiError && err.reason === 'undo_partial') {
                const notChanged = stringList(err.body?.not_changed);
                const putBack = Number(err.body?.put_back ?? 0);
                setMessage({
                    text: t.plural('turnUndo.partial', Number(err.body?.total ?? putBack + notChanged.length), { a: putBack }),
                    notChanged,
                    detail: err.detail,
                });
                setPhase('idle');
                return;
            }
            const nothingChanged = err instanceof api.ApiError && err.httpStatus === 409;
            const detail = err instanceof api.ApiError ? err.detail : String(err);
            setMessage({
                text: t(nothingChanged ? 'turnUndo.failed' : 'turnChanges.undoFailed'),
                reason: nothingChanged && FILE_IN_USE.test(detail) ? t('turnUndo.failed.locked') : undefined,
                detail,
            });
            setPhase('idle');
        }
    }, [originals, refresh, sessionId, t, turn]);

    if (loadError) {
        return (
            <div className="turn-changes is-error" role="note">
                <AlertTriangle size={12} aria-hidden="true" />
                <span>{t('turnChanges.loadError', { error: loadError })}</span>
            </div>
        );
    }
    if (!turn || unrecorded) return null;

    const count = turn.files.length;
    const choices = turn.files.filter((file) => file.turn_start);
    const undone = Boolean(turn.restored_at);
    // A group with no detail is already named in the sentence above it.
    const groups = groupUntracked(turn.untracked, t).filter((g) => g.entries.some((e) => e.detail));

    return (
        <div className="turn-changes" aria-label={t('turnChanges.region')}>
            {(count > 0 || turn.incomplete) && (
                <div className="turn-changes-row">
                    {count > 0 && (
                        <>
                            <span className="turn-changes-summary">
                                {t.plural('mobileApp.changes.summary', count)}
                                {undone && ` · ${t('mobileApp.changes.undone')}`}
                            </span>
                            <button type="button" className="turn-changes-btn" onClick={() => setReviewing(true)}>
                                <FileDiffIcon size={12} aria-hidden="true" /> {t('chg.review')}
                            </button>
                            {!undone && phase !== 'done' && (
                                <button
                                    type="button"
                                    className="turn-changes-btn"
                                    onClick={() => { setOriginals([]); setPhase('confirm'); }}
                                    disabled={phase === 'working'}
                                    aria-haspopup="dialog"
                                >
                                    <Undo2 size={12} aria-hidden="true" /> {phase === 'working' ? t('chg.undoing') : t('mobileApp.changes.undo')}
                                </button>
                            )}
                        </>
                    )}
                    {turn.incomplete && (
                        <QuietNote
                            className="turn-changes-warning"
                            icon={<Info size={12} aria-hidden="true" />}
                            label={untrackedChip(turn.untracked, t)}
                            text={untrackedWarning(turn.untracked, { also: count > 0 }, t)}
                        >
                            {groups.length > 0 && (
                                <ul className="turn-changes-groups">
                                    {groups.map((g) => (
                                        <li key={g.title}>
                                            {g.entries.length === 1 ? (
                                                <span title={g.entries[0].detail || undefined}>
                                                    {g.heading}
                                                    {g.entries[0].label && <> <bdi dir="ltr" className="turn-changes-detail">{g.entries[0].label}</bdi></>}
                                                </span>
                                            ) : (
                                                <details>
                                                    <summary>{g.title}</summary>
                                                    <ul>
                                                        {g.entries.map((e) => (
                                                            <li key={e.detail} title={e.detail || undefined}>
                                                                {e.label
                                                                    ? <bdi dir="ltr">{e.count > 1 ? `${e.label} ×${e.count}` : e.label}</bdi>
                                                                    : t('untracked.noDescription')}
                                                                {!e.label && e.count > 1 && ` ×${e.count}`}
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </details>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </QuietNote>
                    )}
                </div>
            )}
            {message && (
                <div className={`turn-changes-message${phase === 'done' ? ' is-ok' : message.fixable ? ' is-warning' : ' is-error'}`} role={phase === 'done' ? 'status' : 'alert'}>
                    <span>{message.text}</span>
                    {message.reason && <span>{message.reason}</span>}
                    {message.notChanged && message.notChanged.length > 0 && (
                        <UndoFileList paths={message.notChanged} among={turn.files.map((f) => f.path)} onMore={() => setReviewing(true)} />
                    )}
                    {message.detail && (
                        <details className="turn-changes-details">
                            <summary>{t('failedTurn.details')}</summary>
                            <bdi dir="ltr" className="turn-changes-detail">{breakAtSeparators(message.detail)}</bdi>
                            <button type="button" className="turn-changes-btn" onClick={() => void navigator.clipboard?.writeText(message.detail ?? '')}>{t('logs.copy')}</button>
                        </details>
                    )}
                </div>
            )}
            {(phase === 'confirm' || phase === 'conflict') && (
                <UndoConfirmDialog
                    files={turn.files}
                    conflicts={phase === 'conflict' ? conflicts : null}
                    onConfirm={() => void undo(phase === 'conflict')}
                    onCancel={() => setPhase('idle')}
                    onReview={() => { setPhase('idle'); setReviewing(true); }}
                >
                    {choices.length > 0 && (
                        <UndoVersions files={choices} text={t('turnChanges.versions')} originals={originals} onChange={setOriginals} />
                    )}
                </UndoConfirmDialog>
            )}
            {reviewing && (
                <ChangesReview sessionId={sessionId} turn={turn} onClose={() => setReviewing(false)} />
            )}
        </div>
    );
}
