// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { Fragment, useCallback, useState } from 'react';
import { AlertTriangle, FileDiff as FileDiffIcon, Undo2 } from 'lucide-react';
import * as api from '../services/api';
import { useTurnChanges } from '../hooks/useTurnChanges';
import { pluralKey, type PluralKey, type Say } from '../i18n/registry';
import { useT } from '../i18n/useT';
import { announceUndo } from '../utils/undoEvents';
import { undoneText } from '../utils/undoneText';
import { isUndoFixable, requestErrorText, undoRefusalRef } from '../utils/requestErrors';
import { groupUntracked, untrackedChip, untrackedWarning } from '../utils/untrackedWork';
import { ChangesReview } from './ChangesReview';
import { QuietNote } from './QuietNote';
import './TurnChanges.css';

/** Raw text with a line-break point after each path separator. */
const breakAtSeparators = (text: string) => text.split(/(?<=[\\/])/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>);

type Phase = 'idle' | 'confirm' | 'working' | 'conflict' | 'done';

interface TurnChangesProps {
    sessionId: string;
    messageId: number;
}

/** "Undo this turn" and "Review changes" under an answer whose turn changed files. */
export function TurnChanges({ sessionId, messageId }: TurnChangesProps) {
    const t = useT();
    const { turn, error: loadError, refresh } = useTurnChanges(sessionId, messageId);
    // A turn that changed no files has no record.
    const unrecorded = !turn || (turn.files.length === 0 && !turn.incomplete);
    const [phase, setPhase] = useState<Phase>('idle');
    const [message, setMessage] = useState<{ text: string; detail?: string; fixable?: boolean } | null>(null);
    const [reviewing, setReviewing] = useState(false);

    const undo = useCallback(async (force: boolean) => {
        if (!turn) return;
        setPhase('working');
        setMessage(null);
        try {
            const result = await api.undoTurn(sessionId, turn.turn_id, force);
            setMessage({ text: undoneText(result, t) });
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
            const conflict = err instanceof api.ApiError && err.reason === 'conflict';
            setMessage({
                text: t(conflict ? 'mobileApp.changes.undoTurnConflict' : 'turnChanges.undoFailed'),
                detail: err instanceof api.ApiError ? err.detail : String(err),
            });
            setPhase(conflict ? 'conflict' : 'idle');
        }
    }, [refresh, sessionId, t, turn]);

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
    const undone = Boolean(turn.restored_at);
    const groups = groupUntracked(turn.untracked, t);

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
                            {!undone && phase !== 'confirm' && phase !== 'conflict' && (
                                <button
                                    type="button"
                                    className="turn-changes-btn"
                                    onClick={() => setPhase('confirm')}
                                    disabled={phase === 'working'}
                                >
                                    <Undo2 size={12} aria-hidden="true" /> {phase === 'working' ? t('chg.undoing') : t('mobileApp.changes.undo')}
                                </button>
                            )}
                            {phase === 'confirm' && (
                                <span className="turn-changes-confirm" role="group" aria-label={t('turnChanges.confirmLabel')}>
                                    {t.plural('mobileApp.changes.confirm', count)}
                                    <button type="button" className="turn-changes-btn is-primary" onClick={() => void undo(false)}>{t('mobileApp.changes.confirmYes')}</button>
                                    <button type="button" className="turn-changes-btn" onClick={() => setPhase('idle')}>{t('mobileApp.changes.cancel')}</button>
                                </span>
                            )}
                        </>
                    )}
                    {turn.incomplete && (
                        <QuietNote
                            className="turn-changes-warning is-warning"
                            icon={<AlertTriangle size={12} aria-hidden="true" />}
                            label={untrackedChip(turn.untracked, t)}
                            text={untrackedWarning(turn.untracked, { also: count > 0 }, t)}
                        >
                            {groups.length > 0 && (
                                <ul className="turn-changes-groups">
                                    {groups.map((g) => (
                                        <li key={g.kind}>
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
                <div className={`turn-changes-message${phase === 'done' ? ' is-ok' : phase === 'conflict' || message.fixable ? ' is-warning' : ' is-error'}`} role={phase === 'done' ? 'status' : 'alert'}>
                    {message.text}
                    {phase === 'conflict' && (
                        <span className="turn-changes-confirm">
                            <button type="button" className="turn-changes-btn is-danger" onClick={() => void undo(true)}>
                                {t('chg.undoAnyway')}
                            </button>
                            <button type="button" className="turn-changes-btn" onClick={() => { setPhase('idle'); setMessage(null); }}>{t('chg.keep')}</button>
                        </span>
                    )}
                    {message.detail && (
                        <details className="turn-changes-details">
                            <summary>{t('failedTurn.details')}</summary>
                            <bdi dir="ltr" className="turn-changes-detail">{breakAtSeparators(message.detail)}</bdi>
                        </details>
                    )}
                </div>
            )}
            {reviewing && (
                <ChangesReview sessionId={sessionId} turn={turn} onClose={() => setReviewing(false)} />
            )}
        </div>
    );
}
