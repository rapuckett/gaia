// Copyright(C) 2025-2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { ChevronRight } from 'lucide-react';
import { useT } from '../../i18n/useT';
import { CopyPre } from './CopyPre';

/** A failure only the backend's words name: a plain sentence, those words behind Details. */
export function SetupAlert({ text }: { text: string }) {
    const t = useT();
    return (
        <div className="setup-error" role="alert">
            <p>{t('setup.failedLead')}</p>
            <details className="dl-details setup-card-more">
                <summary><ChevronRight size={14} className="setup-card-chevron" aria-hidden="true" />{t('setup.progress.details')}</summary>
                <CopyPre text={text} />
            </details>
        </div>
    );
}
