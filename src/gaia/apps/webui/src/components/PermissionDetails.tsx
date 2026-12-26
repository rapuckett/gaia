// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useT } from '../i18n/useT';
import { IsolatedRuns } from './IsolatedRuns';
import { MarkedText } from './MarkedText';
import { Presence } from './motion/Presence';

interface DetailsProps {
    title: string;
    text: string;
    onClose: () => void;
}

function DetailsDialog({ title, text, onClose }: DetailsProps) {
    const t = useT();
    const dialogRef = useRef<HTMLDivElement>(null);
    useEscapeToClose(true, onClose);
    useFocusTrap(dialogRef, true);
    useDialogFocus(dialogRef, true);
    return (
        <div ref={dialogRef} className="modal-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label={title} data-testid="perm-details">
            <div className="modal-panel perm-details-dialog" onClick={(e) => e.stopPropagation()}>
                <div className="modal-header">
                    <h3><MarkedText text={title} /></h3>
                    <button type="button" className="btn-icon" onClick={onClose} aria-label={t('imageViewer.close')}>
                        <X size={18} aria-hidden="true" />
                    </button>
                </div>
                <div className="modal-body">
                    <pre dir="ltr" className="perm-card-pre"><IsolatedRuns text={text} /></pre>
                </div>
            </div>
        </div>
    );
}

/** A call exactly as the PC sent it, over the app and outside the card it belongs to. */
export function PermissionDetails({ open, ...details }: DetailsProps & { open: boolean }) {
    // Inside #root, so the Arabic letter-spacing reset applies.
    return createPortal(
        <Presence show={open} className="presence--exit-only" z={1000}><DetailsDialog {...details} /></Presence>,
        document.getElementById('root') ?? document.body,
    );
}
