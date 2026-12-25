// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useT } from '../i18n/useT';
import type { IndexFailure } from '../types';
import { indexFailureText } from '../utils/documentLibrary.core';
import { libraryNoticeId, libraryNoticeText, type LibraryNotice } from '../utils/libraryNotices.core';
import { breakableAtFolders } from '../utils/breakableAtFolders';
import { MarkedText, markLtr } from './MarkedText';
import { VOICE_ERROR_TEXT } from '../voice/errors';
import type { VoiceErrorCode } from '../voice/protocol';

/** Under a repeated question that got no finished answer: nothing above it was replaced. */
export function EarlierKeptNotice() {
    const t = useT();
    return <div className="earlier-kept-notice" role="note">{t('msg.earlierKept')}</div>;
}

const withStop = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

/** After leaving a refused voice mode: why it didn't start, with the screen's own action to try again. */
export function VoiceRefusalLine({ code, onAction }: { code: VoiceErrorCode; onAction?: () => void }) {
    const t = useT();
    const { title, action } = VOICE_ERROR_TEXT[code];
    return (
        <div className="voice-refusal-note" role="note" dir="auto">
            <span>{t.compose((say) => `${say('voice.refusal.leadIn')} ${withStop(say(title))}`)}</span>
            {action !== 'none' && onAction && (
                <button type="button" className="voice-refusal-action" onClick={onAction}>
                    {t(action === 'download' ? 'voice.download' : 'voice.retry')}
                </button>
            )}
        </div>
    );
}

/** One quiet line saying older turns left the model's view. */
export function HistoryNotice({ text }: { text: string }) {
    return <div className="history-notice" role="note">{text}</div>;
}

/** Notes on files the documents library kept or refused; names and paths read left to right and break only between folders. */
export function LibraryNotices({ notices }: { notices: LibraryNotice[] }) {
    const t = useT();
    return (
        <div className="library-notices" role="note">
            {notices.map((notice, index) => (
                <div key={`${index}-${libraryNoticeId(notice)}`} dir="auto">
                    {typeof notice === 'string' ? notice : <MarkedText text={libraryNoticeText(t, notice, markLtr)} piece={breakableAtFolders} />}
                </div>
            ))}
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
