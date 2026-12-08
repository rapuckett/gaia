// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '../i18n/useT';
import type { IndexFailure } from '../types';
import { indexFailureText } from '../utils/documentLibrary.core';

/** One quiet line saying older turns left the model's view. */
export function HistoryNotice({ text }: { text: string }) {
    return <div className="history-notice" role="note">{text}</div>;
}

export function LibraryNotices({ notices }: { notices: string[] }) {
    return (
        <div className="library-notices" role="note">
            {notices.map((notice, index) => <div key={`${index}-${notice}`} dir="auto">{notice}</div>)}
        </div>
    );
}

/** Under a saved answer: the attached documents its turn couldn't index, with the PC's own error when GAIA named no cause. */
export function IndexFailureNotices({ failures }: { failures: IndexFailure[] }) {
    const t = useT();
    return (
        <div className="index-failures" role="note">
            {failures.map((failure, index) => (
                <div key={`${index}-${failure.doc}`} className="index-failure">
                    <div>{indexFailureText(t, failure, 'chat.indexFailure.noKind')}</div>
                    {failure.error && !failure.error_kind && <div className="index-failure-detail" dir="auto">{failure.error}</div>}
                </div>
            ))}
        </div>
    );
}
