// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { X } from 'lucide-react';
import { useT } from '../i18n/useT';
import { durationMs } from '../utils/motion';

/** The close button of a passing message. The style sheet shows it only on one whose text is cut. */
export function ToastClose({ onClose }: { onClose: () => void }) {
    const t = useT();
    return (
        <button
            type="button"
            className="toast-dismiss toast-close"
            aria-label={t('banner.dismiss')}
            onClick={(e) => {
                const message = e.currentTarget.closest<HTMLElement>('.toast, .mem-toast');
                if (typeof message?.animate !== 'function') return onClose();
                const faded = message.animate([{}, { opacity: 0 }], { duration: durationMs('--duration-fast'), fill: 'forwards' });
                void faded.finished.then(onClose, onClose);
            }}
        >
            <X size={14} aria-hidden="true" />
        </button>
    );
}
