// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useT } from '../i18n/useT';
import type { MessageKey } from '../i18n/registry';
import type { TurnFileChange } from '../types/changes';
import { baseName } from '../utils/undoneText';
import { SplitName } from './SplitName';

/** Files shown per group before "+N more". */
export const UNDO_LIST_MAX = 5;

const GROUPS: ReadonlyArray<{ change: TurnFileChange['change']; heading: MessageKey }> = [
    { change: 'edited', heading: 'turnUndo.group.edited' },
    { change: 'created', heading: 'turnUndo.group.created' },
    { change: 'deleted', heading: 'turnUndo.group.deleted' },
];

/** File names, middle-cut with the extension kept; the full path is the tooltip and the accessible name. */
export function UndoFileList({ paths, onMore }: { paths: readonly string[]; onMore: () => void }) {
    const t = useT();
    const shown = paths.slice(0, UNDO_LIST_MAX);
    const more = paths.length - shown.length;
    return (
        <ul className="undo-confirm-list">
            {shown.map((path) => (
                <li key={path}>
                    <SplitName className="undo-confirm-name" name={baseName(path)} title={path} aria-label={path} />
                </li>
            ))}
            {more > 0 && (
                <li>
                    <button type="button" className="undo-confirm-more" onClick={onMore}>{t('turnUndo.more', { n: more })}</button>
                </li>
            )}
        </ul>
    );
}

interface UndoConfirmDialogProps {
    files: readonly TurnFileChange[];
    /** Files that changed after the turn; set once an undo was refused for them. */
    conflicts: readonly string[] | null;
    onConfirm: () => void;
    onCancel: () => void;
    onReview: () => void;
}

/** Asks before putting a turn's files back. Cancel has focus, so Enter and Esc both leave everything alone. */
export function UndoConfirmDialog({ files, conflicts, onConfirm, onCancel, onReview }: UndoConfirmDialogProps) {
    const t = useT();
    const dialogRef = useRef<HTMLDivElement>(null);
    const cancelRef = useRef<HTMLButtonElement>(null);
    useEscapeToClose(true, onCancel);
    useFocusTrap(dialogRef, true);
    useDialogFocus(dialogRef, true, () => cancelRef.current);
    const conflict = conflicts !== null;
    return (
        <div className="modal-overlay" onClick={onCancel}>
            <div
                ref={dialogRef}
                className="modal-panel undo-confirm"
                role="dialog"
                aria-modal="true"
                aria-label={t('turnChanges.confirmLabel')}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="modal-body undo-confirm-body">
                    {conflict ? (
                        <>
                            <p className="undo-confirm-conflict" role="alert">
                                <AlertTriangle size={14} aria-hidden="true" /> <span>{t('turnUndo.conflict')}</span>
                            </p>
                            <UndoFileList paths={conflicts} onMore={onReview} />
                        </>
                    ) : (
                        <>
                            <p className="undo-confirm-question">{t.plural('mobileApp.changes.confirm', files.length)}</p>
                            {GROUPS.map(({ change, heading }) => {
                                const paths = files.filter((f) => f.change === change).map((f) => f.path);
                                return paths.length === 0 ? null : (
                                    <section key={change} className="undo-confirm-group">
                                        <h4 className="undo-confirm-heading">{t(heading)}</h4>
                                        <UndoFileList paths={paths} onMore={onReview} />
                                    </section>
                                );
                            })}
                        </>
                    )}
                </div>
                <div className="undo-confirm-actions">
                    <button ref={cancelRef} type="button" className="btn-secondary" onClick={onCancel}>{t('mobileApp.changes.cancel')}</button>
                    <button type="button" className="btn-danger undo-confirm-go" onClick={onConfirm}>
                        {conflict ? t('turnUndo.putBackAnyway') : t.plural('turnUndo.putBack', files.length)}
                    </button>
                </div>
            </div>
        </div>
    );
}
