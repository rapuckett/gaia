// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useT } from '../i18n/useT';
import type { TurnFileChange } from '../types/changes';
import { baseName } from '../utils/undoneText';
import { sharedNameFolders, undoGroups, undoListHead } from '../utils/undoGroups.core';
import { SplitName } from './SplitName';

/** File names, middle-cut with the extension kept; the full path is the tooltip and the accessible name. A name two of `among` share is followed by the folder that tells them apart. */
export function UndoFileList({ paths, among = paths, onMore }: { paths: readonly string[]; among?: readonly string[]; onMore: () => void }) {
    const t = useT();
    const { shown, more } = undoListHead(paths);
    const folders = sharedNameFolders(among);
    return (
        <ul className="undo-confirm-list">
            {shown.map((path) => (
                <li key={path}>
                    <SplitName className="undo-confirm-name" name={baseName(path)} title={path} aria-label={path} />
                    {folders.has(path) && (
                        <span className="undo-confirm-folder" title={path}>
                            <span aria-hidden="true">·</span> <bdi dir="ltr">{folders.get(path)}</bdi>
                        </span>
                    )}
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
    /** Extra choices shown under the file list, such as which version comes back. */
    children?: ReactNode;
}

/** Asks before putting a turn's files back. Cancel has focus, so Enter and Esc both leave everything alone. */
export function UndoConfirmDialog({ files, conflicts, onConfirm, onCancel, onReview, children }: UndoConfirmDialogProps) {
    const t = useT();
    const dialogRef = useRef<HTMLDivElement>(null);
    const cancelRef = useRef<HTMLButtonElement>(null);
    useEscapeToClose(true, onCancel);
    useFocusTrap(dialogRef, true);
    useDialogFocus(dialogRef, true, () => cancelRef.current);
    const conflict = conflicts !== null;
    const among = files.map((f) => f.path);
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
                            <UndoFileList paths={conflicts} among={[...among, ...conflicts]} onMore={onReview} />
                        </>
                    ) : (
                        <>
                            <p className="undo-confirm-question">{t.plural('mobileApp.changes.confirm', files.length)}</p>
                            {undoGroups(files).map(({ change, heading, paths }) => (
                                <section key={change} className="undo-confirm-group">
                                    <h4 className="undo-confirm-heading">{t(heading)}</h4>
                                    <UndoFileList paths={paths} among={among} onMore={onReview} />
                                </section>
                            ))}
                        </>
                    )}
                    {children}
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
